const axios = require('axios');
const pool  = require('../db/pool');

// ── Get M-Pesa OAuth access token ─────────────────────────────────────────
async function getAccessToken() {
  const key    = process.env.MPESA_CONSUMER_KEY;
  const secret = process.env.MPESA_CONSUMER_SECRET;
  const auth   = Buffer.from(`${key}:${secret}`).toString('base64');

  const url = process.env.MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'
    : 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials';

  const response = await axios.get(url, {
    headers: { Authorization: `Basic ${auth}` }
  });

  return response.data.access_token;
}

// ── Generate M-Pesa password (base64 of shortcode+passkey+timestamp) ──────
function getMpesaPassword() {
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey   = process.env.MPESA_PASSKEY;
  const timestamp = new Date().toISOString()
    .replace(/[-T:.Z]/g, '').slice(0, 14);
  const password  = Buffer.from(`${shortcode}${passkey}${timestamp}`)
    .toString('base64');
  return { password, timestamp };
}

// ── POST /api/payments/mpesa/stk ──────────────────────────────────────────
// Initiates STK Push — sends payment prompt to customer's phone
async function initiateSTKPush(req, res) {
  const { booking_id, phone } = req.body;

  if (!booking_id || !phone) {
    return res.status(400).json({ error: 'booking_id and phone are required.' });
  }

  // Normalize phone number to 254XXXXXXXXX format
  let normalizedPhone = phone.replace(/\s+/g, '');
  if (normalizedPhone.startsWith('0')) {
    normalizedPhone = '254' + normalizedPhone.slice(1);
  }
  if (normalizedPhone.startsWith('+')) {
    normalizedPhone = normalizedPhone.slice(1);
  }

  try {
    // Get booking details
    const bookingResult = await pool.query(
      `SELECT b.*, r.name AS rental_name
       FROM   bookings b
       JOIN   rentals  r ON b.rental_id = r.id
       WHERE  b.id = $1 AND b.guest_id  = $2`,
      [booking_id, req.user.userId]
    );

    if (!bookingResult.rows[0]) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = bookingResult.rows[0];

    if (booking.status === 'confirmed') {
      return res.status(400).json({ error: 'Booking already paid.' });
    }

    // Amount must be a whole number for M-Pesa
    const amount = Math.ceil(parseFloat(booking.total_price));

    const accessToken       = await getAccessToken();
    const { password, timestamp } = getMpesaPassword();

    const url = process.env.MPESA_ENV === 'production'
      ? 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'
      : 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest';

    const payload = {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password:          password,
      Timestamp:         timestamp,
      TransactionType:   'CustomerPayBillOnline',
      Amount:            amount,
      PartyA:            normalizedPhone,
      PartyB:            process.env.MPESA_SHORTCODE,
      PhoneNumber:       normalizedPhone,
      CallBackURL:       process.env.MPESA_CALLBACK_URL,
      AccountReference:  `UWAZI-${booking_id}`,
      TransactionDesc:   `Payment for ${booking.rental_name}`
    };

    const response = await axios.post(url, payload, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    const { CheckoutRequestID, ResponseCode, ResponseDescription } = response.data;

    if (ResponseCode !== '0') {
      return res.status(400).json({ error: ResponseDescription });
    }

    // Save the CheckoutRequestID — we match it when callback arrives
    await pool.query(
      `UPDATE bookings
       SET    mpesa_ref  = $1,
              updated_at = NOW()
       WHERE  id = $2`,
      [CheckoutRequestID, booking_id]
    );

    res.json({
      message: `Payment request sent to ${phone}. Check your phone and enter your M-Pesa PIN.`,
      checkout_request_id: CheckoutRequestID,
    });

  } catch (err) {
    console.error('STK Push error:', err.response?.data || err.message);
    res.status(500).json({ error: 'M-Pesa request failed. Please try again.' });
  }
}

// ── POST /api/payments/mpesa/callback ─────────────────────────────────────
// Safaricom calls this URL after payment succeeds or fails
// This endpoint must be publicly accessible (use ngrok during development)
async function mpesaCallback(req, res) {
  const callback = req.body?.Body?.stkCallback;

  if (!callback) {
    return res.status(400).json({ error: 'Invalid callback' });
  }

  const { CheckoutRequestID, ResultCode, ResultDesc, CallbackMetadata } = callback;

  try {
    // Find the booking by CheckoutRequestID
    const bookingResult = await pool.query(
      'SELECT * FROM bookings WHERE mpesa_ref = $1',
      [CheckoutRequestID]
    );

    if (!bookingResult.rows[0]) {
      console.error('Callback: booking not found for', CheckoutRequestID);
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    const booking = bookingResult.rows[0];

    if (ResultCode === 0) {
      // Payment successful
      // Extract M-Pesa receipt number from metadata
      const items    = CallbackMetadata?.Item || [];
      const receipt  = items.find(i => i.Name === 'MpesaReceiptNumber')?.Value;
      const amount   = items.find(i => i.Name === 'Amount')?.Value;

      await pool.query(
        `UPDATE bookings
         SET    status     = 'confirmed',
                mpesa_ref  = $1,
                updated_at = NOW()
         WHERE  id = $2`,
        [receipt || CheckoutRequestID, booking.id]
      );

      console.log(`✅ Payment confirmed: Booking ${booking.id}, Receipt ${receipt}, Amount KES ${amount}`);

    } else {
      // Payment failed or cancelled by user
      console.log(`❌ Payment failed: ${ResultDesc}`);

      // Release the booked days
      await pool.query(
        'DELETE FROM booked_days WHERE booking_id = $1', [booking.id]
      );

      await pool.query(
        `UPDATE bookings
         SET status = 'cancelled', updated_at = NOW()
         WHERE id = $1`, [booking.id]
      );
    }

  } catch (err) {
    console.error('Callback processing error:', err);
  }

  // Always respond with 200 to Safaricom
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
}

// ── GET /api/payments/status/:bookingId ───────────────────────────────────
// Frontend polls this to check if payment went through
async function checkPaymentStatus(req, res) {
  try {
    const result = await pool.query(
      'SELECT id, status, mpesa_ref FROM bookings WHERE id = $1 AND guest_id = $2',
      [req.params.bookingId, req.user.userId]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    res.json({ booking: result.rows[0] });

  } catch (err) {
    res.status(500).json({ error: 'Status check failed.' });
  }
}

module.exports = { initiateSTKPush, mpesaCallback, checkPaymentStatus };
