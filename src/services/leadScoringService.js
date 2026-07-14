const pool = require('../config/db');
const { scoreLead } = require('./claudeService');

/**
 * Create or update a lead in the database
 * @param {object} leadData - {name, phone, email, company, industry, location, ...}
 * @returns {Promise<{leadId: string, created: boolean}>}
 */
async function upsertLead(leadData) {
  const connection = await pool.getConnection();
  try {
    const {
      name,
      phone,
      email,
      company,
      industry,
      location,
      gst_number,
      productInterest,
      quantity,
      budget,
      urgency,
      leadSource = 'inbound',
    } = leadData;

    // Check if lead exists by phone
    const [existingLeads] = await connection.execute(
      'SELECT id FROM leads WHERE phone = ?',
      [phone]
    );

    let leadId;
    const leadScore = scoreLead({
      name,
      company,
      productInterest,
      quantity,
      budget,
      urgency,
      decisionMaker: leadData.decisionMaker || false,
    });

    if (existingLeads.length > 0) {
      // Update existing lead
      leadId = existingLeads[0].id;
      await connection.execute(
        `UPDATE leads SET 
          name = COALESCE(?, name),
          email = COALESCE(?, email),
          company = COALESCE(?, company),
          industry = COALESCE(?, industry),
          location = COALESCE(?, location),
          gst_number = COALESCE(?, gst_number),
          lead_score = ?,
          last_contact_at = NOW()
        WHERE id = ?`,
        [name, email, company, industry, location, gst_number, leadScore, leadId]
      );
    } else {
      // Create new lead
      const [result] = await connection.execute(
        `INSERT INTO leads (name, phone, email, company, industry, location, gst_number, lead_score, lead_source, created_at, last_contact_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [name, phone, email, company, industry, location, gst_number, leadScore, leadSource]
      );

      leadId = result.insertId;
    }

    return {
      leadId,
      leadScore,
      created: existingLeads.length === 0,
    };
  } finally {
    connection.release();
  }
}

/**
 * Get lead details by ID
 * @param {string} leadId - Lead ID
 * @returns {Promise<object>}
 */
async function getLeadById(leadId) {
  const connection = await pool.getConnection();
  try {
    const [leads] = await connection.execute(
      'SELECT * FROM leads WHERE id = ?',
      [leadId]
    );

    if (leads.length === 0) {
      return null;
    }

    const lead = leads[0];

    // Get recent calls for this lead
    const [calls] = await connection.execute(
      `SELECT id, call_type, intent, created_at, products_discussed, quotation_sent, whatsapp_sent
       FROM calls WHERE lead_id = ? ORDER BY created_at DESC LIMIT 5`,
      [leadId]
    );

    lead.recentCalls = calls;

    return lead;
  } finally {
    connection.release();
  }
}

/**
 * Log a call/interaction to the database
 * @param {object} callData - {leadId, callType, intent, transcript, summary, productsDiscussed, ...}
 * @returns {Promise<{callId: string}>}
 */
async function logCall(callData) {
  const connection = await pool.getConnection();
  try {
    const {
      leadId,
      callType = 'inbound',
      intent,
      intentConfidence,
      transcript,
      summary,
      productsDiscussed = [],
      quotationSent = false,
      whatsappSent = false,
      escalated = false,
      escalationReason,
    } = callData;

    const [result] = await connection.execute(
      `INSERT INTO calls (lead_id, call_type, intent, intent_confidence, transcript, summary, products_discussed, quotation_sent, whatsapp_sent, escalated, escalation_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        leadId,
        callType,
        intent,
        intentConfidence || null,
        transcript || null,
        summary || null,
        JSON.stringify(productsDiscussed),
        quotationSent,
        whatsappSent,
        escalated,
        escalationReason || null,
      ]
    );

    return {
      callId: result.insertId,
    };
  } finally {
    connection.release();
  }
}

/**
 * Update lead score based on call outcomes
 * @param {string} leadId - Lead ID
 * @param {object} outcomes - {quotationSent, whatsappSent, escalated, decisionMaker, ...}
 * @returns {Promise<{newScore: number}>}
 */
async function updateLeadScore(leadId, outcomes = {}) {
  const connection = await pool.getConnection();
  try {
    const [leads] = await connection.execute(
      'SELECT lead_score FROM leads WHERE id = ?',
      [leadId]
    );

    if (leads.length === 0) {
      return { newScore: 0 };
    }

    let newScore = leads[0].lead_score;

    // Add points for actions
    if (outcomes.quotationSent) newScore += 10;
    if (outcomes.whatsappSent) newScore += 5;
    if (outcomes.decisionMaker) newScore += 15;

    // Subtract points for negative outcomes
    if (outcomes.escalated) newScore -= 5;
    if (outcomes.rejected) newScore -= 20;

    newScore = Math.max(0, Math.min(newScore, 100)); // Clamp 0-100

    await connection.execute('UPDATE leads SET lead_score = ? WHERE id = ?', [newScore, leadId]);

    return { newScore };
  } finally {
    connection.release();
  }
}

/**
 * Get qualified leads (high-scoring, ready for sales)
 * @param {number} minScore - Minimum lead score (default: 60)
 * @param {number} limit - Number of leads to return
 * @returns {Promise<array>}
 */
async function getQualifiedLeads(minScore = 60, limit = 10) {
  const connection = await pool.getConnection();
  try {
    const [leads] = await connection.execute(
      `SELECT id, name, company, phone, email, lead_score, lead_status, last_contact_at
       FROM leads WHERE lead_score >= ? AND lead_status IN ('new', 'qualified')
       ORDER BY lead_score DESC, last_contact_at ASC
       LIMIT ?`,
      [minScore, limit]
    );

    return leads;
  } finally {
    connection.release();
  }
}

/**
 * Search leads by name, company, or phone
 * @param {string} query - Search term
 * @returns {Promise<array>}
 */
async function searchLeads(query) {
  const connection = await pool.getConnection();
  try {
    const [leads] = await connection.execute(
      `SELECT id, name, company, phone, email, lead_score, lead_status
       FROM leads
       WHERE name LIKE ? OR company LIKE ? OR phone LIKE ?
       ORDER BY lead_score DESC
       LIMIT 20`,
      [`%${query}%`, `%${query}%`, `%${query}%`]
    );

    return leads;
  } finally {
    connection.release();
  }
}

module.exports = {
  upsertLead,
  getLeadById,
  logCall,
  updateLeadScore,
  getQualifiedLeads,
  searchLeads,
};

