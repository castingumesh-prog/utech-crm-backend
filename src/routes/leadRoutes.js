const express = require('express');
const { body } = require('express-validator');
const { 
  createLead, 
  getLeads, 
  getLead, 
  updateLead,
  convertToCustomer,
  deleteLead,
  getLeadScore
} = require('../controllers/leadController');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Create new lead
router.post(
  '/',
  auth,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('mobile').trim().notEmpty().withMessage('Mobile is required'),
    body('email').optional().isEmail().withMessage('Invalid email'),
    body('budget').optional().isFloat({ min: 0 }).withMessage('Budget must be >= 0'),
  ],
  validate,
  createLead
);

// Get all leads with filters
router.get('/', auth, getLeads);

// Get single lead with activities and follow-ups
router.get('/:id', auth, getLead);

// Update lead
router.put(
  '/:id',
  auth,
  [
    body('name').optional().trim(),
    body('mobile').optional().trim(),
    body('email').optional().isEmail(),
    body('status').optional().isIn(['NEW', 'CONTACTED', 'QUALIFIED', 'UNQUALIFIED', 'CONVERTED']),
    body('score').optional().isInt({ min: 0, max: 100 }),
  ],
  validate,
  updateLead
);

// Convert lead to customer
router.post(
  '/:id/convert',
  auth,
  [
    body('customer_code').trim().notEmpty().withMessage('Customer code is required'),
    body('company_name').optional().trim(),
  ],
  validate,
  convertToCustomer
);

// Get lead score
router.get('/:id/score', auth, getLeadScore);

// Delete lead
router.delete('/:id', auth, deleteLead);

module.exports = router;
