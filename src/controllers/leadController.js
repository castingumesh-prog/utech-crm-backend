const pool = require('../config/db');
const { maskListContacts, maskEntityContacts } = require('../utils/contactMasking');
const { getPaginationParams, formatPaginatedResponse } = require('../utils/pagination');
const { sendWhatsAppMessage } = require('../services/whatsappService');
const { sendEmail } = require('../services/emailService');

// Create Lead with WhatsApp welcome message
exports.createLead = async (req, res, next) => {
  try {
    const { name, mobile, email, source, requirement, budget } = req.body;

    if (!name || !mobile) {
      return res.status(400).json({ success: false, message: 'name and mobile are required' });
    }

    await pool.query(
      'INSERT INTO sequence_counters (name, val) VALUES (\'lead\', 1) ON DUPLICATE KEY UPDATE val = val + 1'
    );
    const [[counter]] = await pool.query('SELECT val FROM sequence_counters WHERE name = \'lead\'');
    const lead_code = `LD-${String(counter.val).padStart(5, '0')}`;

    const [result] = await pool.query(
      'INSERT INTO leads (lead_code, name, mobile, email, source, status, score, requirement, budget) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [lead_code, name, mobile, email || null, source || 'Website', 'NEW', 0, requirement || null, budget || 0]
    );

    const leadId = result.insertId;

    // Log activity
    await pool.query(
      'INSERT INTO activities (lead_id, user_id, activity_type, notes) VALUES (?, ?, ?, ?)',
      [leadId, req.user?.id || null, 'LEAD_CREATED', `New lead created: ${name}`]
    );

    // Log audit
    await pool.query(
      'INSERT INTO audit_logs (user_id, action, module_name, record_id) VALUES (?, ?, ?, ?)',
      [req.user?.id || null, 'CREATE', 'leads', leadId]
    );

    // Send WhatsApp welcome message (async, non-blocking)
    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(mobile);
    
    const welcomeMsg = `Hi ${name}! 👋 Welcome to U TECH Fire & Safety. Your Lead ID is ${lead_code}. We'll be in touch soon with our team!`;
    sendWhatsAppMessage(formattedPhone, welcomeMsg).catch(err => 
      console.error(`[Lead] WhatsApp welcome failed for ${mobile}:`, err.message)
    );

    res.status(201).json({ 
      success: true, 
      id: leadId, 
      lead_code,
      message: 'Lead created and welcome message sent'
    });
  } catch (err) {
    next(err);
  }
};

// Get all leads with pagination
exports.getLeads = async (req, res, next) => {
  try {
    const { limit, offset, page } = getPaginationParams(req.query);
    const status = req.query.status || null;
    
    let query = 'SELECT * FROM leads';
    const params = [];
    
    if (status) {
      query += ' WHERE status = ?';
      params.push(status);
    }
    
    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    
    const [rows] = await pool.query(query, params);
    
    let countQuery = 'SELECT COUNT(*) as total FROM leads';
    const countParams = [];
    if (status) {
      countQuery += ' WHERE status = ?';
      countParams.push(status);
    }
    
    const [[{ total }]] = await pool.query(countQuery, countParams);
    const safe = maskListContacts(rows, req.user.role);
    res.json(formatPaginatedResponse(safe, total, page, limit));
  } catch (err) {
    next(err);
  }
};

// Get single lead
exports.getLead = async (req, res, next) => {
  try {
    const [[row]] = await pool.query('SELECT * FROM leads WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ success: false, message: 'Lead not found' });
    
    // Get activities
    const [activities] = await pool.query(
      'SELECT * FROM activities WHERE lead_id = ? ORDER BY created_at DESC',
      [req.params.id]
    );
    
    // Get follow-ups
    const [followUps] = await pool.query(
      'SELECT * FROM follow_ups WHERE lead_id = ? ORDER BY follow_up_date DESC',
      [req.params.id]
    );
    
    const response = maskEntityContacts(row, req.user.role);
    response.activities = activities;
    response.follow_ups = followUps;
    
    res.json(response);
  } catch (err) {
    next(err);
  }
};

// Update lead with activity log
exports.updateLead = async (req, res, next) => {
  try {
    const { name, mobile, email, source, status, requirement, budget, score, assigned_to } = req.body;
    const [[existing]] = await pool.query('SELECT * FROM leads WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Lead not found' });

    const updates = {
      name: name || existing.name,
      mobile: mobile || existing.mobile,
      email: email || existing.email,
      source: source || existing.source,
      status: status || existing.status,
      requirement: requirement || existing.requirement,
      budget: budget || existing.budget,
      score: score !== undefined ? score : existing.score,
      assigned_to: assigned_to || existing.assigned_to,
    };

    await pool.query(
      'UPDATE leads SET name=?, mobile=?, email=?, source=?, status=?, requirement=?, budget=?, score=?, assigned_to=? WHERE id=?',
      [
        updates.name,
        updates.mobile,
        updates.email,
        updates.source,
        updates.status,
        updates.requirement,
        updates.budget,
        updates.score,
        updates.assigned_to,
        req.params.id,
      ]
    );

    // Log activity for status change
    if (status && status !== existing.status) {
      await pool.query(
        'INSERT INTO activities (lead_id, user_id, activity_type, notes) VALUES (?, ?, ?, ?)',
        [req.params.id, req.user?.id || null, 'STATUS_CHANGE', `Status changed from ${existing.status} to ${status}`]
      );

      // Send WhatsApp notification on status change
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(updates.mobile);
      
      const statusMsg = `Hi ${updates.name}! 📋 Your lead status has been updated to: ${status}`;
      sendWhatsAppMessage(formattedPhone, statusMsg).catch(err => 
        console.error(`[Lead] Status update WhatsApp failed:`, err.message)
      );
    }

    await pool.query(
      'INSERT INTO audit_logs (user_id, action, module_name, record_id) VALUES (?, ?, ?, ?)',
      [req.user?.id || null, 'UPDATE', 'leads', req.params.id]
    );

    res.json({ success: true, message: 'Lead updated successfully' });
  } catch (err) {
    next(err);
  }
};

// Convert lead to customer
exports.convertToCustomer = async (req, res, next) => {
  try {
    const { customer_code, company_name } = req.body;
    const [[lead]] = await pool.query('SELECT * FROM leads WHERE id = ?', [req.params.id]);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });

    const [result] = await pool.query(
      'INSERT INTO customers (customer_code, company_name, contact_person, mobile, email, lead_id) VALUES (?, ?, ?, ?, ?, ?)',
      [customer_code, company_name || lead.name, lead.name, lead.mobile, lead.email, lead.id]
    );

    // Update lead status
    await pool.query(
      'UPDATE leads SET status = ?, assigned_to = NULL WHERE id = ?',
      ['CONVERTED', req.params.id]
    );

    // Log activity
    await pool.query(
      'INSERT INTO activities (lead_id, user_id, activity_type, notes) VALUES (?, ?, ?, ?)',
      [req.params.id, req.user?.id || null, 'LEAD_CONVERTED', `Lead converted to customer: ${result.insertId}`]
    );

    // Send WhatsApp conversion message
    const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
    const formattedPhone = formatPhone(lead.mobile);
    
    const conversionMsg = `Congratulations ${lead.name}! 🎉 You're now a valued customer. Your Customer ID is CUST-${result.insertId}. Thank you for choosing U TECH!`;
    sendWhatsAppMessage(formattedPhone, conversionMsg).catch(err => 
      console.error(`[Lead] Conversion WhatsApp failed:`, err.message)
    );

    res.status(201).json({ 
      success: true, 
      customer_id: result.insertId,
      message: 'Lead converted to customer successfully'
    });
  } catch (err) {
    next(err);
  }
};

// Delete lead
exports.deleteLead = async (req, res, next) => {
  try {
    const [[lead]] = await pool.query('SELECT * FROM leads WHERE id = ?', [req.params.id]);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });

    await pool.query('DELETE FROM leads WHERE id = ?', [req.params.id]);

    await pool.query(
      'INSERT INTO audit_logs (user_id, action, module_name, record_id) VALUES (?, ?, ?, ?)',
      [req.user?.id || null, 'DELETE', 'leads', req.params.id]
    );

    res.json({ success: true, message: 'Lead deleted successfully' });
  } catch (err) {
    next(err);
  }
};

// Get lead score (for lead ranking/prioritization)
exports.getLeadScore = async (req, res, next) => {
  try {
    const [[lead]] = await pool.query('SELECT id, score, status, budget FROM leads WHERE id = ?', [req.params.id]);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    
    res.json({
      success: true,
      lead_id: lead.id,
      current_score: lead.score,
      status: lead.status,
      potential_value: lead.budget,
      recommendation: lead.score >= 70 ? 'HOT LEAD - Follow up immediately' : lead.score >= 50 ? 'WARM LEAD - Schedule follow-up' : 'COLD LEAD - Nurture over time'
    });
  } catch (err) {
    next(err);
  }
};
