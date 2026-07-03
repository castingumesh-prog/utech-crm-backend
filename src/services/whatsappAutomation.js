const pool = require('../config/db');
const { sendWhatsAppMessage } = require('./whatsappService');

/**
 * WhatsApp Automation Service
 * Handles automated WhatsApp messages for CRM workflows
 */

// Send quotation created notification
async function notifyQuotationCreated(quotationId, customerId) {
  try {
    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [quotationId]);
    const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [customerId]);

    if (!quotation || !customer || !customer.mobile) return;

    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(customer.mobile);
    
    const msg = `Hi ${customer.company_name}! 📄 Your quotation ${quotation.quotation_no} has been created. Total Amount: ₹${parseFloat(quotation.total_amount).toLocaleString('en-IN')}. Please review at your earliest convenience.`;
    
    await sendWhatsAppMessage(formattedPhone, msg);
  } catch (error) {
    console.error('[WhatsApp Automation] Quote created notification failed:', error.message);
  }
}

// Send work order started notification
async function notifyWorkOrderStarted(workOrderId, customerId) {
  try {
    const [[wo]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [workOrderId]);
    const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [customerId]);

    if (!wo || !customer || !customer.mobile) return;

    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(customer.mobile);
    
    const msg = `Hi ${customer.company_name}! 🚀 Work Order ${wo.work_order_no} has started. Our team is working on it. You'll receive updates as we progress.`;
    
    await sendWhatsAppMessage(formattedPhone, msg);
  } catch (error) {
    console.error('[WhatsApp Automation] Work order started notification failed:', error.message);
  }
}

// Send work order completion notification
async function notifyWorkOrderCompleted(workOrderId, customerId) {
  try {
    const [[wo]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [workOrderId]);
    const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [customerId]);

    if (!wo || !customer || !customer.mobile) return;

    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(customer.mobile);
    
    const msg = `Excellent news ${customer.company_name}! ✅ Work Order ${wo.work_order_no} has been completed successfully. Thank you for trusting U TECH Fire & Safety!`;
    
    await sendWhatsAppMessage(formattedPhone, msg);
  } catch (error) {
    console.error('[WhatsApp Automation] Work order completion notification failed:', error.message);
  }
}

// Send payment received notification
async function notifyPaymentReceived(paymentId, customerId) {
  try {
    const [[payment]] = await pool.query('SELECT * FROM payments WHERE id = ?', [paymentId]);
    const [[customer]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [customerId]);

    if (!payment || !customer || !customer.mobile) return;

    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(customer.mobile);
    
    const msg = `Hi ${customer.company_name}! ✅ We've received your payment of ₹${parseFloat(payment.amount).toLocaleString('en-IN')}. Thank you! Invoice ${payment.payment_ref} is confirmed.`;
    
    await sendWhatsAppMessage(formattedPhone, msg);
  } catch (error) {
    console.error('[WhatsApp Automation] Payment received notification failed:', error.message);
  }
}

// Send follow-up reminder
async function sendFollowUpReminder(followUpId) {
  try {
    const [[followUp]] = await pool.query('SELECT * FROM follow_ups WHERE id = ?', [followUpId]);
    if (!followUp) return;

    let customer = null;
    if (followUp.customer_id) {
      const [[cust]] = await pool.query('SELECT company_name, mobile FROM customers WHERE id = ?', [followUp.customer_id]);
      customer = cust;
    } else if (followUp.lead_id) {
      const [[lead]] = await pool.query('SELECT name as company_name, mobile FROM leads WHERE id = ?', [followUp.lead_id]);
      customer = lead;
    }

    if (!customer || !customer.mobile) return;

    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(customer.mobile);
    
    const followUpDate = new Date(followUp.follow_up_date).toLocaleDateString();
    const msg = `Hi ${customer.company_name}! 📅 Reminder: You have a follow-up scheduled for today. ${followUp.notes ? `Note: ${followUp.notes}` : ''} Please confirm if you're available.`;
    
    await sendWhatsAppMessage(formattedPhone, msg);
    
    // Update follow-up status
    await pool.query('UPDATE follow_ups SET status = ? WHERE id = ?', ['COMPLETED', followUpId]);
  } catch (error) {
    console.error('[WhatsApp Automation] Follow-up reminder failed:', error.message);
  }
}

// Send daily lead scorecard
async function sendLeadScorecard(userId) {
  try {
    const [[user]] = await pool.query('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) return;

    const [leads] = await pool.query(
      'SELECT COUNT(*) as total, SUM(CASE WHEN status = "NEW" THEN 1 ELSE 0 END) as new_leads FROM leads WHERE assigned_to = ?',
      [userId]
    );

    const [[stats]] = leads[0] || { total: 0, new_leads: 0 };
    
    const msg = `📊 Daily Scorecard for ${user.name}:\n- Total Leads: ${stats.total}\n- New Leads: ${stats.new_leads}\n\nKeep up the great work!`;
    
    // Store as notification in DB (if user has WhatsApp contact)
    await pool.query(
      'INSERT INTO notifications (user_id, title, message) VALUES (?, ?, ?)',
      [userId, 'Daily Lead Scorecard', msg]
    );
  } catch (error) {
    console.error('[WhatsApp Automation] Lead scorecard failed:', error.message);
  }
}

// Send task assignment notification
async function notifyTaskAssignment(workOrderId, assignedToUserId) {
  try {
    const [[wo]] = await pool.query('SELECT * FROM work_orders WHERE id = ?', [workOrderId]);
    const [[user]] = await pool.query('SELECT name FROM users WHERE id = ?', [assignedToUserId]);

    if (!wo || !user) return;

    // Store as in-app notification
    await pool.query(
      'INSERT INTO notifications (user_id, title, message) VALUES (?, ?, ?)',
      [assignedToUserId, 'New Work Order Assigned', `Work Order ${wo.work_order_no} has been assigned to you`]
    );
  } catch (error) {
    console.error('[WhatsApp Automation] Task assignment notification failed:', error.message);
  }
}

// Scheduled: Send overdue quotation reminders every morning
async function sendOverdueQuotationReminders() {
  try {
    const [quotations] = await pool.query(`
      SELECT q.*, c.company_name, c.mobile 
      FROM quotations q
      JOIN customers c ON q.customer_id = c.id
      WHERE q.status = 'SENT' 
        AND DATEDIFF(CURDATE(), q.quotation_date) > 3
        AND c.mobile IS NOT NULL
    `);

    for (const q of quotations) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(q.mobile);
      
      const daysOverdue = Math.floor((new Date() - new Date(q.quotation_date)) / (1000 * 60 * 60 * 24));
      const msg = `Hi ${q.company_name}! ⏰ Your quotation ${q.quotation_no} is pending for ${daysOverdue} days. Please confirm to proceed. Call us if you have any questions.`;
      
      await sendWhatsAppMessage(formattedPhone, msg);
    }
  } catch (error) {
    console.error('[WhatsApp Automation] Overdue reminder failed:', error.message);
  }
}

// Scheduled: Check and send pending payment reminders
async function checkAndSendPaymentReminders() {
  try {
    const [reminders] = await pool.query(`
      SELECT pr.*, q.quotation_no, c.company_name, c.mobile
      FROM payment_reminders pr
      JOIN quotations q ON pr.quotation_id = q.id
      JOIN customers c ON q.customer_id = c.id
      WHERE pr.status = 'PENDING' AND pr.reminder_date <= NOW()
    `);

    for (const r of reminders) {
      if (r.mobile) {
        const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
        const formattedPhone = formatPhone(r.mobile);
        
        const msg = `Hi ${r.company_name}! 💰 Payment reminder for quotation ${r.quotation_no}. Please complete your payment to proceed.`;
        
        await sendWhatsAppMessage(formattedPhone, msg);
        
        // Mark as sent
        await pool.query(
          'UPDATE payment_reminders SET status = ?, sent_at = NOW() WHERE id = ?',
          ['SENT', r.id]
        );
      }
    }
  } catch (error) {
    console.error('[WhatsApp Automation] Payment reminder check failed:', error.message);
  }
}

module.exports = {
  notifyQuotationCreated,
  notifyWorkOrderStarted,
  notifyWorkOrderCompleted,
  notifyPaymentReceived,
  sendFollowUpReminder,
  sendLeadScorecard,
  notifyTaskAssignment,
  sendOverdueQuotationReminders,
  checkAndSendPaymentReminders,
};
