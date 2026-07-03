const pool = require('../config/db');
const saveAuditLog = require('../services/saveAuditLog');
const { getPaginationParams, formatPaginatedResponse } = require('../utils/pagination');
const { sendWhatsAppMessage } = require('../services/whatsappService');

// Create work order
exports.createWorkOrder = async (req, res, next) => {
  try {
    const { customer_id, quotation_id, work_order_date, items = [], status, assigned_to, tasks = [] } = req.body;

    if (!customer_id) {
      return res.status(400).json({ success: false, message: 'customer_id is required' });
    }

    await pool.query(
      'INSERT INTO sequence_counters (name, val) VALUES (\'work_order\', 1) ON DUPLICATE KEY UPDATE val = val + 1'
    );
    const [[counter]] = await pool.query('SELECT val FROM sequence_counters WHERE name = \'work_order\'');
    const year = new Date().getFullYear();
    const work_order_no = `UT-WO-${year}-${String(counter.val).padStart(6, '0')}`;

    // If linked to quotation, pull total from it
    let total_amount = 0;
    if (quotation_id) {
      const [[qt]] = await pool.query('SELECT total_amount FROM quotations WHERE id = ?', [quotation_id]);
      if (qt) total_amount = Number(qt.total_amount);
    }

    const [result] = await pool.query(
      'INSERT INTO work_orders (work_order_no, quotation_id, customer_id, work_order_date, total_amount, status, assigned_to, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        work_order_no,
        quotation_id || null,
        customer_id,
        work_order_date || new Date(),
        total_amount,
        status || 'OPEN',
        assigned_to || null,
        req.user?.id || null,
      ]
    );

    const woId = result.insertId;

    // Save work order items
    if (items.length > 0) {
      const itemRows = items.map(item => [
        woId,
        item.product_id || null,
        item.product_name || 'Custom Task',
        Number(item.qty || 1),
        item.description || null,
      ]);
      await pool.query(
        'INSERT INTO work_order_items (work_order_id, product_id, product_name, qty, description) VALUES ?',
        [itemRows]
      );
    }

    // Save tasks/checklist
    if (tasks.length > 0) {
      const taskRows = tasks.map(task => [
        woId,
        task.task_name,
        false,
        null,
        null,
      ]);
      await pool.query(
        'INSERT INTO work_order_tasks (work_order_id, task_name, is_completed, completed_at, completed_by) VALUES ?',
        [taskRows]
      );
    }

    // Log activity
    await pool.query(
      'INSERT INTO activities (customer_id, user_id, activity_type, notes) VALUES (?, ?, ?, ?)',
      [customer_id, req.user?.id || null, 'WORK_ORDER_CREATED', `Work Order ${work_order_no} created`]
    );

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'work_orders',
      action: 'CREATE',
      recordId: woId,
      newData: { work_order_no, customer_id, total_amount },
    });

    // Send WhatsApp notification to customer
    const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [customer_id]);
    if (customer && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! 🛠️ Your work order ${work_order_no} has been created. Our team will begin work soon. Thank you for your trust!`;
      sendWhatsAppMessage(formattedPhone, msg).catch(err => 
        console.error('[WorkOrder] WhatsApp creation failed:', err.message)
      );
    }

    // Notify assigned technician
    if (assigned_to) {
      const [[tech]] = await pool.query('SELECT name FROM users WHERE id = ?', [assigned_to]);
      if (tech) {
        // This could be a notification in DB or push notification
        await pool.query(
          'INSERT INTO notifications (user_id, title, message) VALUES (?, ?, ?)',
          [assigned_to, 'New Work Order Assigned', `Work Order ${work_order_no} has been assigned to you`]
        );
      }
    }

    res.status(201).json({ 
      success: true, 
      id: woId, 
      work_order_no,
      message: 'Work order created successfully'
    });
  } catch (err) {
    next(err);
  }
};

// Get all work orders
exports.getWorkOrders = async (req, res, next) => {
  try {
    const { limit, offset, page } = getPaginationParams(req.query);
    const status = req.query.status || null;
    const assignedTo = req.query.assigned_to || null;

    let query = 'SELECT * FROM work_orders';
    const params = [];
    const conditions = [];

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (assignedTo) {
      conditions.push('assigned_to = ?');
      params.push(assignedTo);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const [rows] = await pool.query(query, params);

    let countQuery = 'SELECT COUNT(*) as total FROM work_orders';
    const countParams = [];
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
      countParams.push(...params.slice(0, params.length - 2));
    }

    const [[{ total }]] = await pool.query(countQuery, countParams);
    res.json(formatPaginatedResponse(rows, total, page, limit));
  } catch (err) {
    next(err);
  }
};

// Get single work order with items and tasks
exports.getWorkOrder = async (req, res, next) => {
  try {
    const [[row]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ success: false, message: 'Work order not found' });
    
    const [items] = await pool.query('SELECT * FROM work_order_items WHERE work_order_id = ?', [req.params.id]);
    const [tasks] = await pool.query('SELECT * FROM work_order_tasks WHERE work_order_id = ?', [req.params.id]);
    
    res.json({ ...row, items, tasks });
  } catch (err) {
    next(err);
  }
};

// Update work order status with WhatsApp notification
exports.updateWorkOrderStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const validStatuses = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
    
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ 
        success: false, 
        message: `Status must be one of: ${validStatuses.join(', ')}` 
      });
    }

    const [[wo]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [req.params.id]);
    if (!wo) return res.status(404).json({ success: false, message: 'Work order not found' });

    await pool.query('UPDATE work_orders SET status = ? WHERE id = ?', [status, req.params.id]);

    // Send WhatsApp status update
    if (wo.customer_id) {
      const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [wo.customer_id]);
      
      if (customer && customer.mobile) {
        const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
        const formattedPhone = formatPhone(customer.mobile);
        
        let statusMsg = '';
        if (status === 'IN_PROGRESS') {
          statusMsg = `Hi ${customer.company_name}! 🚀 Work Order ${wo.work_order_no} is now in progress. Our team is working on it.`;
        } else if (status === 'COMPLETED') {
          statusMsg = `Excellent news ${customer.company_name}! ✅ Work Order ${wo.work_order_no} has been completed. Thank you for your business!`;
        } else if (status === 'CANCELLED') {
          statusMsg = `Hi ${customer.company_name}, Work Order ${wo.work_order_no} has been cancelled. Please contact us for details.`;
        }

        if (statusMsg) {
          sendWhatsAppMessage(formattedPhone, statusMsg).catch(err => 
            console.error('[WorkOrder] Status WhatsApp failed:', err.message)
          );
        }
      }
    }

    // Log activity
    await pool.query(
      'INSERT INTO activities (customer_id, user_id, activity_type, notes) VALUES (?, ?, ?, ?)',
      [wo.customer_id, req.user?.id || null, 'WO_STATUS_CHANGE', `Work Order ${wo.work_order_no} status changed to ${status}`]
    );

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'work_orders',
      action: 'STATUS_CHANGE',
      recordId: req.params.id,
      newData: { status },
    });

    res.json({ success: true, message: `Work order status updated to ${status}` });
  } catch (err) {
    next(err);
  }
};

// Add task to work order
exports.addTask = async (req, res, next) => {
  try {
    const { task_name } = req.body;
    const [[wo]] = await pool.query('SELECT id FROM work_orders WHERE id = ?', [req.params.id]);
    if (!wo) return res.status(404).json({ success: false, message: 'Work order not found' });

    const [result] = await pool.query(
      'INSERT INTO work_order_tasks (work_order_id, task_name, is_completed) VALUES (?, ?, ?)',
      [req.params.id, task_name, false]
    );

    res.status(201).json({ 
      success: true, 
      id: result.insertId,
      message: 'Task added successfully'
    });
  } catch (err) {
    next(err);
  }
};

// Complete task
exports.completeTask = async (req, res, next) => {
  try {
    const { taskId } = req.params;
    const [[task]] = await pool.query('SELECT * FROM work_order_tasks WHERE id = ?', [taskId]);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    const now = new Date();
    await pool.query(
      'UPDATE work_order_tasks SET is_completed = ?, completed_at = ?, completed_by = ? WHERE id = ?',
      [true, now, req.user?.id || null, taskId]
    );

    res.json({ success: true, message: 'Task completed successfully' });
  } catch (err) {
    next(err);
  }
};

// Get work order tasks progress
exports.getTaskProgress = async (req, res, next) => {
  try {
    const [[wo]] = await pool.query('SELECT id FROM work_orders WHERE id = ?', [req.params.id]);
    if (!wo) return res.status(404).json({ success: false, message: 'Work order not found' });

    const [[progress]] = await pool.query(
      'SELECT COUNT(*) as total, SUM(CASE WHEN is_completed = 1 THEN 1 ELSE 0 END) as completed FROM work_order_tasks WHERE work_order_id = ?',
      [req.params.id]
    );

    const total = progress.total || 0;
    const completed = progress.completed || 0;
    const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

    res.json({
      success: true,
      total_tasks: total,
      completed_tasks: completed,
      percentage_complete: percentage,
    });
  } catch (err) {
    next(err);
  }
};

// Delete work order
exports.deleteWorkOrder = async (req, res, next) => {
  try {
    const [[wo]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [req.params.id]);
    if (!wo) return res.status(404).json({ success: false, message: 'Work order not found' });

    await pool.query('DELETE FROM work_orders WHERE id = ?', [req.params.id]);

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'work_orders',
      action: 'DELETE',
      recordId: req.params.id,
    });

    res.json({ success: true, message: 'Work order deleted successfully' });
  } catch (err) {
    next(err);
  }
};
