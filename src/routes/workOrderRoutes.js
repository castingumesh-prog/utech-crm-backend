const express = require('express');
const { body } = require('express-validator');
const {
  createWorkOrder,
  getWorkOrders,
  getWorkOrder,
  updateWorkOrderStatus,
  addTask,
  completeTask,
  getTaskProgress,
  deleteWorkOrder,
} = require('../controllers/workOrderController');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Create work order
router.post(
  '/',
  auth,
  [
    body('customer_id').isInt().withMessage('Customer ID is required'),
    body('quotation_id').optional().isInt(),
    body('items').optional().isArray(),
    body('items.*.product_name').optional().trim(),
    body('items.*.qty').optional().isInt({ min: 1 }),
    body('tasks').optional().isArray(),
    body('tasks.*.task_name').optional().trim(),
  ],
  validate,
  createWorkOrder
);

// Get all work orders
router.get('/', auth, getWorkOrders);

// Get single work order with items and tasks
router.get('/:id', auth, getWorkOrder);

// Update work order status
router.patch(
  '/:id/status',
  auth,
  [body('status').isIn(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])],
  validate,
  updateWorkOrderStatus
);

// Add task to work order
router.post(
  '/:id/tasks',
  auth,
  [body('task_name').trim().notEmpty().withMessage('Task name is required')],
  validate,
  addTask
);

// Complete task
router.patch(
  '/:id/tasks/:taskId/complete',
  auth,
  completeTask
);

// Get task progress
router.get('/:id/tasks/progress', auth, getTaskProgress);

// Delete work order
router.delete('/:id', auth, deleteWorkOrder);

module.exports = router;
