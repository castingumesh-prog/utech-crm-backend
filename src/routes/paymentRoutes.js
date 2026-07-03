const express = require('express');
const { body } = require('express-validator');
const {
  createOrder,
  verifyPayment,
  recordManualPayment,
  getPayments,
  getPayment,
  sendPaymentReminder,
  getPaymentStats,
  handlePaymentFailure,
} = require('../controllers/paymentController');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Create payment order (Razorpay or Manual)
router.post(
  '/orders',
  auth,
  [
    body('quotation_id').isInt().withMessage('Quotation ID is required'),
    body('amount_paise').isInt({ min: 1 }).withMessage('Amount in paise is required'),
    body('payment_method').optional().isIn(['RAZORPAY', 'BANK_TRANSFER', 'CASH', 'CHEQUE']),
    body('customer_id').optional().isInt(),
    body('notes').optional().trim(),
  ],
  validate,
  createOrder
);

// Verify Razorpay payment
router.post(
  '/verify',
  auth,
  [
    body('razorpay_order_id').trim().notEmpty(),
    body('razorpay_payment_id').trim().notEmpty(),
    body('razorpay_signature').trim().notEmpty(),
    body('payment_id').isInt(),
  ],
  validate,
  verifyPayment
);

// Record manual payment
router.post(
  '/manual',
  auth,
  [
    body('payment_id').isInt().withMessage('Payment ID is required'),
    body('bank_ref').trim().notEmpty().withMessage('Bank reference is required'),
    body('notes').optional().trim(),
  ],
  validate,
  recordManualPayment
);

// Get all payments with filters
router.get('/', auth, getPayments);

// Get single payment
router.get('/:id', auth, getPayment);

// Send payment reminder
router.post(
  '/reminder/send',
  auth,
  [
    body('quotation_id').isInt().withMessage('Quotation ID is required'),
    body('reminder_type').optional().isIn(['WHATSAPP', 'EMAIL']),
  ],
  validate,
  sendPaymentReminder
);

// Get payment statistics
router.get('/stats/dashboard', auth, getPaymentStats);

// Handle payment failure
router.post(
  '/failure',
  auth,
  [
    body('payment_id').isInt().withMessage('Payment ID is required'),
    body('reason').optional().trim(),
  ],
  validate,
  handlePaymentFailure
);

module.exports = router;
