// ── routes/payments.js ───────────────────────────────────────────────────
const express = require('express');
const router  = express.Router();
const {
  initiateSTKPush, mpesaCallback, checkPaymentStatus
} = require('../controllers/paymentsController');
const { authenticate } = require('../middleware/auth');

// STK Push — guest initiates payment
router.post('/mpesa/stk',                  authenticate, initiateSTKPush);

// Callback — Safaricom calls this (no auth — it's Safaricom calling us)
router.post('/mpesa/callback',             mpesaCallback);

// Poll payment status
router.get('/status/:bookingId',           authenticate, checkPaymentStatus);

module.exports = router;
