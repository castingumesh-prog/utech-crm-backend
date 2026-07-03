const express = require('express');
const { body } = require('express-validator');
const {
  createQuotation,
  getQuotations,
  getQuotation,
  updateQuotationStatus,
  sendQuotation,
  deleteQuotation,
} = require('../controllers/quotationController');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Create quotation
router.post(
  '/',
  auth,
  [
    body('customer_id').optional().isInt(),
    body('lead_id').optional().isInt(),
    body('items').isArray({ min: 1 }).withMessage('At least one item required'),
    body('items.*.product_name').trim().notEmpty(),
    body('items.*.qty').isInt({ min: 1 }),
    body('items.*.unit_price').isFloat({ min: 0 }),
    body('items.*.gst_percent').optional().isFloat({ min: 0, max: 100 }),
  ],
  validate,
  createQuotation
);

// Get all quotations
router.get('/', auth, getQuotations);

// Get single quotation with items
router.get('/:id', auth, getQuotation);

// Update quotation status
router.patch(
  '/:id/status',
  auth,
  [body('status').isIn(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'])],
  validate,
  updateQuotationStatus
);

// Send quotation via WhatsApp and/or Email
router.post(
  '/:id/send',
  auth,
  [
    body('send_whatsapp').optional().isBoolean(),
    body('send_email').optional().isBoolean(),
  ],
  validate,
  sendQuotation
);

// Delete quotation
router.delete('/:id', auth, deleteQuotation);

module.exports = router;
