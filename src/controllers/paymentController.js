const Razorpay = require('razorpay');
const crypto = require('node:crypto');
const pool = require('../config/db');
const saveAuditLog = require('../services/saveAuditLog');
const { sendWhatsAppMessage } = require('../services/whatsappService');
const { sendEmail } = require('../services/emailService');
const { getPaginationParams, formatPaginatedResponse } = require('../utils/pagination');

let razorpay = null;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

// Create payment order
exports.createOrder = async (req, res, next) => {
  try {
    const { quotation_id, customer_id, amount_paise, payment_method = 'RAZORPAY', notes = '' } = req.body;

    if (!quotation_id || !amount_paise) {
      return res.status(400).json({ 
        success: false, 
        message: 'quotation_id and amount_paise are required' 
      });
    }

    // Generate payment reference
    await pool.query(
      'INSERT INTO sequence_counters (name, val) VALUES (\'payment\', 1) ON DUPLICATE KEY UPDATE val = val + 1'
    );
    const [[counter]] = await pool.query('SELECT val FROM sequence_counters WHERE name = \'payment\'');
    const payment_ref = `PAY-${String(counter.val).padStart(8, '0')}`;

    // Create payment record in DB
    const [paymentResult] = await pool.query(
      'INSERT INTO payments (payment_ref, quotation_id, customer_id, amount, currency, payment_method, status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        payment_ref,
        quotation_id,
        customer_id || null,
        (Number(amount_paise) / 100).toFixed(2),
        'INR',
        payment_method,
        'PENDING',
        notes,
        req.user?.id || null,
      ]
    );

    const paymentId = paymentResult.insertId;

    // If Razorpay is configured, create order
    if (razorpay && payment_method === 'RAZORPAY') {
      try {
        const order = await razorpay.orders.create({
          amount: Number(amount_paise),
          currency: 'INR',
          receipt: payment_ref,
          notes: { quotation_id, payment_ref },
        });

        await pool.query(
          'UPDATE payments SET razorpay_order_id = ? WHERE id = ?',
          [order.id, paymentId]
        );

        await saveAuditLog({
          userId: req.user?.id || null,
          moduleName: 'payments',
          action: 'ORDER_CREATED',
          recordId: paymentId,
          newData: { razorpay_order_id: order.id, amount: amount_paise, payment_ref },
        });

        res.json({ 
          success: true, 
          payment_id: paymentId,
          payment_ref,
          order_id: order.id, 
          amount: order.amount, 
          currency: order.currency,
          razorpay_key: process.env.RAZORPAY_KEY_ID,
        });
      } catch (rzpError) {
        console.error('Razorpay order creation error:', rzpError);
        // Fall back to manual payment option
        res.json({ 
          success: true, 
          payment_id: paymentId,
          payment_ref,
          mock: true,
          message: 'Payment order created (Razorpay unavailable, use manual payment)'
        });
      }
    } else {
      // Manual payment option
      res.json({ 
        success: true, 
        payment_id: paymentId,
        payment_ref,
        mock: true,
        message: 'Payment order created - awaiting manual payment details'
      });
    }
  } catch (err) {
    next(err);
  }
};

// Verify Razorpay payment
exports.verifyPayment = async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, payment_id } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ 
        success: false, 
        message: 'Missing payment verification fields' 
      });
    }

    // Verify signature
    const secret = process.env.RAZORPAY_KEY_SECRET || '';
    const body = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');

    const a = Buffer.from(razorpay_signature);
    const b = Buffer.from(expected);

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(400).json({ 
        success: false, 
        message: 'Payment signature verification failed' 
      });
    }

    // Update payment record
    const now = new Date();
    const [paymentUpdate] = await pool.query(
      'UPDATE payments SET razorpay_payment_id = ?, razorpay_signature = ?, status = ?, paid_at = ? WHERE id = ?',
      [razorpay_payment_id, razorpay_signature, 'CAPTURED', now, payment_id]
    );

    // Get payment and quotation details
    const [[payment]] = await pool.query('SELECT * FROM payments WHERE id = ?', [payment_id]);
    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [payment.quotation_id]);

    // Update quotation status to ACCEPTED
    if (quotation) {
      await pool.query('UPDATE quotations SET status = ? WHERE id = ?', ['ACCEPTED', payment.quotation_id]);
    }

    // Get customer details for notifications
    const [[customer]] = await pool.query('SELECT * FROM customers WHERE id = ?', [payment.customer_id]);

    // Send WhatsApp payment confirmation
    if (customer && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! ✅ Payment of ₹${parseFloat(payment.amount).toLocaleString('en-IN')} has been received successfully. Your quotation ${quotation.quotation_no} is confirmed. Thank you!`;
      sendWhatsAppMessage(formattedPhone, msg).catch(err => 
        console.error('[Payment] WhatsApp confirmation failed:', err.message)
      );
    }

    // Send Email receipt
    if (customer && customer.email) {
      await sendEmail({
        to: customer.email,
        subject: `Payment Confirmation - ${payment.payment_ref}`,
        html: `
          <h2>Payment Received</h2>
          <p>Dear ${customer.company_name},</p>
          <p>Your payment has been successfully received.</p>
          <p><strong>Payment Details:</strong></p>
          <ul>
            <li>Payment Reference: ${payment.payment_ref}</li>
            <li>Amount: ₹${parseFloat(payment.amount).toLocaleString('en-IN')}</li>
            <li>Quotation: ${quotation.quotation_no}</li>
            <li>Date: ${now.toLocaleDateString()}</li>
          </ul>
          <p>Thank you for your business!</p>
          <p>Best regards,<br/>U TECH Fire & Safety Team</p>
        `,
      });
    }

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'payments',
      action: 'PAYMENT_VERIFIED',
      recordId: payment_id,
      newData: { razorpay_payment_id, status: 'CAPTURED' },
    });

    res.json({ 
      success: true, 
      message: 'Payment verified successfully',
      payment_ref: payment.payment_ref
    });
  } catch (err) {
    next(err);
  }
};

// Record manual payment
exports.recordManualPayment = async (req, res, next) => {
  try {
    const { payment_id, bank_ref, notes = '' } = req.body;

    const [[payment]] = await pool.query('SELECT * FROM payments WHERE id = ?', [payment_id]);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });

    const now = new Date();
    await pool.query(
      'UPDATE payments SET bank_ref = ?, status = ?, paid_at = ?, notes = ? WHERE id = ?',
      [bank_ref, 'CAPTURED', now, notes, payment_id]
    );

    // Update quotation status
    if (payment.quotation_id) {
      await pool.query('UPDATE quotations SET status = ? WHERE id = ?', ['ACCEPTED', payment.quotation_id]);
    }

    // Get customer and send notification
    const [[customer]] = await pool.query('SELECT * FROM customers WHERE id = ?', [payment.customer_id]);
    if (customer && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! ✅ We've received your payment of ₹${parseFloat(payment.amount).toLocaleString('en-IN')}. Thank you! Your order is confirmed.`;
      sendWhatsAppMessage(formattedPhone, msg).catch(err => 
        console.error('[Payment] WhatsApp manual payment confirmation failed:', err.message)
      );
    }

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'payments',
      action: 'MANUAL_PAYMENT_RECORDED',
      recordId: payment_id,
      newData: { bank_ref, status: 'CAPTURED' },
    });

    res.json({ success: true, message: 'Manual payment recorded successfully' });
  } catch (err) {
    next(err);
  }
};

// Get all payments
exports.getPayments = async (req, res, next) => {
  try {
    const { limit, offset, page } = getPaginationParams(req.query);
    const status = req.query.status || null;
    const customerId = req.query.customer_id || null;

    let query = 'SELECT * FROM payments';
    const params = [];
    const conditions = [];

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (customerId) {
      conditions.push('customer_id = ?');
      params.push(customerId);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const [rows] = await pool.query(query, params);

    let countQuery = 'SELECT COUNT(*) as total FROM payments';
    const countParams = [];
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
      countParams.push(...params.slice(0, params.length - 2));
    }

    const [[{ total }]] = await pool.query(countQuery, countParams);
    
    const safe = rows.map(p => ({
      ...p,
      amount: parseFloat(p.amount),
      razorpay_signature: undefined, // Don't expose signature
    }));

    res.json(formatPaginatedResponse(safe, total, page, limit));
  } catch (err) {
    next(err);
  }
};

// Get single payment
exports.getPayment = async (req, res, next) => {
  try {
    const [[payment]] = await pool.query('SELECT * FROM payments WHERE id = ?', [req.params.id]);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    
    const safe = {
      ...payment,
      amount: parseFloat(payment.amount),
      razorpay_signature: undefined,
    };
    
    res.json(safe);
  } catch (err) {
    next(err);
  }
};

// Send payment reminder
exports.sendPaymentReminder = async (req, res, next) => {
  try {
    const { quotation_id, reminder_type = 'WHATSAPP' } = req.body;

    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [quotation_id]);
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' });

    const [[customer]] = await pool.query('SELECT * FROM customers WHERE id = ?', [quotation.customer_id]);
    if (!customer) return res.status(400).json({ success: false, message: 'Customer not found' });

    const amount = parseFloat(quotation.total_amount).toLocaleString('en-IN');

    if (reminder_type === 'WHATSAPP' && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! 💰 Reminder: Your quotation ${quotation.quotation_no} for ₹${amount} is pending payment. Please confirm to proceed.`;
      await sendWhatsAppMessage(formattedPhone, msg);
    } else if (reminder_type === 'EMAIL' && customer.email) {
      await sendEmail({
        to: customer.email,
        subject: `Payment Reminder - Quotation ${quotation.quotation_no}`,
        html: `
          <h2>Payment Reminder</h2>
          <p>Dear ${customer.company_name},</p>
          <p>This is a reminder that your quotation is pending payment.</p>
          <p><strong>Quotation Details:</strong></p>
          <ul>
            <li>Quotation Number: ${quotation.quotation_no}</li>
            <li>Amount: ₹${amount}</li>
          </ul>
          <p>Please confirm your payment to proceed with the work.</p>
          <p>Best regards,<br/>U TECH Fire & Safety Team</p>
        `,
      });
    }

    // Record reminder in DB
    const reminderDate = new Date();
    await pool.query(
      'INSERT INTO payment_reminders (quotation_id, reminder_date, reminder_type, status) VALUES (?, ?, ?, ?)',
      [quotation_id, reminderDate, reminder_type, 'SENT']
    );

    res.json({ 
      success: true, 
      message: `Payment reminder sent via ${reminder_type}` 
    });
  } catch (err) {
    next(err);
  }
};

// Get payment statistics
exports.getPaymentStats = async (req, res, next) => {
  try {
    const [[stats]] = await pool.query(`
      SELECT 
        COUNT(*) as total_payments,
        SUM(CASE WHEN status = 'CAPTURED' THEN amount ELSE 0 END) as total_received,
        SUM(CASE WHEN status = 'PENDING' THEN amount ELSE 0 END) as total_pending,
        COUNT(CASE WHEN status = 'FAILED' THEN 1 END) as failed_count,
        AVG(amount) as avg_payment_amount
      FROM payments
    `);

    res.json({
      success: true,
      total_payments: stats.total_payments,
      total_received: parseFloat(stats.total_received || 0).toFixed(2),
      total_pending: parseFloat(stats.total_pending || 0).toFixed(2),
      failed_payments: stats.failed_count,
      average_payment: parseFloat(stats.avg_payment_amount || 0).toFixed(2),
    });
  } catch (err) {
    next(err);
  }
};

// Handle payment failure
exports.handlePaymentFailure = async (req, res, next) => {
  try {
    const { payment_id, reason = '' } = req.body;

    const [[payment]] = await pool.query('SELECT * FROM payments WHERE id = ?', [payment_id]);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });

    await pool.query(
      'UPDATE payments SET status = ?, notes = ? WHERE id = ?',
      ['FAILED', reason, payment_id]
    );

    // Notify customer
    const [[customer]] = await pool.query('SELECT * FROM customers WHERE id = ?', [payment.customer_id]);
    if (customer && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! ⚠️ Your payment of ₹${parseFloat(payment.amount).toLocaleString('en-IN')} failed. Please retry or contact us.`;
      sendWhatsAppMessage(formattedPhone, msg).catch(err => 
        console.error('[Payment] Failure WhatsApp failed:', err.message)
      );
    }

    res.json({ success: true, message: 'Payment failure recorded' });
  } catch (err) {
    next(err);
  }
};
