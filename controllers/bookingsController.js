const pool = require('../db/pool');

// ── POST /api/bookings ─────────────────────────────────────────────────────
async function createBooking(req, res) {
  const { rental_id, check_in, check_out, guests, notes } = req.body;

  if (!rental_id || !check_in || !check_out || !guests) {
    return res.status(400).json({
      error: 'rental_id, check_in, check_out and guests are required.'
    });
  }

  const ci = new Date(check_in);
  const co = new Date(check_out);

  if (isNaN(ci) || isNaN(co)) {
    return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
  }
  if (ci >= co) {
    return res.status(400).json({ error: 'Check-out must be after check-in.' });
  }
  if (ci < new Date()) {
    return res.status(400).json({ error: 'Check-in cannot be in the past.' });
  }

  // Open a dedicated client for the transaction
  // (pool.query auto-commits — we need manual control here)
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // ── Step 1: Fetch and lock the rental ──────────────────────────────────
    // FOR UPDATE locks the row — no other transaction can modify it
    // until we COMMIT or ROLLBACK
    const rentalResult = await client.query(
      `SELECT r.*, u.full_name AS host_name
       FROM   rentals r
       JOIN   users   u ON r.host_id = u.id
       WHERE  r.id = $1 AND r.active = TRUE
       FOR UPDATE`,
      [rental_id]
    );

    if (rentalResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Rental not found or no longer available.' });
    }

    const rental = rentalResult.rows[0];

    // ── Step 2: Validate business rules ────────────────────────────────────
    if (rental.host_id === req.user.userId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'You cannot book your own property.' });
    }

    if (parseInt(guests) > rental.max_guests) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `This property allows maximum ${rental.max_guests} guests.`
      });
    }

    // ── Step 3: Check availability ─────────────────────────────────────────
    // Are any days in our range already booked?
    const conflictResult = await client.query(
      `SELECT booked_date FROM booked_days
       WHERE  rental_id   = $1
       AND    booked_date >= $2
       AND    booked_date <  $3`,
      [rental_id, check_in, check_out]
    );

    if (conflictResult.rows.length > 0) {
      await client.query('ROLLBACK');
      const taken = conflictResult.rows
        .map(r => r.booked_date.toISOString().slice(0, 10))
        .join(', ');
      return res.status(409).json({
        error: `These dates are already booked: ${taken}`
      });
    }

    // ── Step 4: Calculate price ─────────────────────────────────────────────
    const msPerDay = 86400000;
    const nights   = Math.round((co - ci) / msPerDay);
    const total    = nights * parseFloat(rental.price_per_night);

    // ── Step 5: Create booking record (status = 'pending') ─────────────────
    const bookingResult = await client.query(
      `INSERT INTO bookings
         (rental_id, guest_id, check_in, check_out,
          guests, total_price, currency, status, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
       RETURNING *`,
      [rental_id, req.user.userId,
       check_in, check_out,
       guests, total, rental.currency,
       notes || null]
    );

    const booking = bookingResult.rows[0];

    // ── Step 6: Mark each day as booked ────────────────────────────────────
    const current = new Date(ci);
    while (current < co) {
      const dateStr = current.toISOString().slice(0, 10);
      await client.query(
        `INSERT INTO booked_days (rental_id, booking_id, booked_date)
         VALUES ($1, $2, $3)`,
        [rental_id, booking.id, dateStr]
      );
      current.setDate(current.getDate() + 1);
    }

    // ── Step 7: Commit everything ───────────────────────────────────────────
    await client.query('COMMIT');

    res.status(201).json({
      message:   'Booking created! Proceed to payment.',
      booking: {
        ...booking,
        rental_name:  rental.name,
        host_name:    rental.host_name,
        nights,
        total_price:  total,
        currency:     rental.currency,
      }
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('createBooking error:', err);
    res.status(500).json({ error: 'Booking failed. Please try again.' });
  } finally {
    client.release();
  }
}

// ── GET /api/bookings/my ───────────────────────────────────────────────────
async function getMyBookings(req, res) {
  try {
    const result = await pool.query(
      `SELECT b.*,
              r.name          AS rental_name,
              r.city          AS rental_city,
              r.price_per_night,
              p.url           AS rental_photo,
              u.full_name     AS host_name
       FROM   bookings b
       JOIN   rentals  r ON b.rental_id = r.id
       LEFT JOIN rental_photos p
              ON p.rental_id = r.id AND p.is_cover = TRUE
       JOIN   users    u ON r.host_id   = u.id
       WHERE  b.guest_id = $1
       ORDER  BY b.created_at DESC`,
      [req.user.userId]
    );

    res.json({ bookings: result.rows });

  } catch (err) {
    console.error('getMyBookings error:', err);
    res.status(500).json({ error: 'Failed to fetch bookings.' });
  }
}

// ── GET /api/bookings/hosting ──────────────────────────────────────────────
// Bookings made on the logged-in user's properties
async function getHostingBookings(req, res) {
  try {
    const result = await pool.query(
      `SELECT b.*,
              r.name      AS rental_name,
              r.city      AS rental_city,
              u.full_name AS guest_name,
              u.phone     AS guest_phone,
              u.email     AS guest_email
       FROM   bookings b
       JOIN   rentals  r ON b.rental_id  = r.id
       JOIN   users    u ON b.guest_id   = u.id
       WHERE  r.host_id = $1
       ORDER  BY b.check_in ASC`,
      [req.user.userId]
    );

    res.json({ bookings: result.rows });

  } catch (err) {
    console.error('getHostingBookings error:', err);
    res.status(500).json({ error: 'Failed to fetch hosting bookings.' });
  }
}

// ── PATCH /api/bookings/:id/cancel ────────────────────────────────────────
async function cancelBooking(req, res) {
  const { id } = req.params;
  const client  = await pool.connect();

  try {
    await client.query('BEGIN');

    const check = await client.query(
      'SELECT * FROM bookings WHERE id = $1', [id]
    );

    if (!check.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = check.rows[0];

    if (booking.guest_id !== req.user.userId && req.user.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Not your booking.' });
    }

    if (booking.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Booking already cancelled.' });
    }

    // Release the booked days back to available
    await client.query(
      'DELETE FROM booked_days WHERE booking_id = $1', [id]
    );

    // Update booking status
    await client.query(
      `UPDATE bookings SET status = 'cancelled', updated_at = NOW()
       WHERE id = $1`, [id]
    );

    await client.query('COMMIT');

    res.json({ message: 'Booking cancelled. Dates are now available again.' });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('cancelBooking error:', err);
    res.status(500).json({ error: 'Failed to cancel booking.' });
  } finally {
    client.release();
  }
}

module.exports = {
  createBooking, getMyBookings, getHostingBookings, cancelBooking
};
