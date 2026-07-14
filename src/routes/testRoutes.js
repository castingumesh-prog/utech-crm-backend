const express = require('express');
const router = express.Router();
const conversationFlow = require('../services/conversationFlowService');
const leadScoringService = require('../services/leadScoringService');

/**
 * POST /api/test/inbound-call
 * Simulate an inbound call
 *
 * Body: {
 *   customerName: "John Doe",
 *   phone: "+919999999999",
 *   email: "john@example.com",
 *   company: "Acme Corp",
 *   message: "Do you have hydrant valves?"
 * }
 */
router.post('/inbound-call', async (req, res) => {
  try {
    const { customerName, phone, email, company, message } = req.body;

    if (!phone || !message) {
      return res.status(400).json({
        error: 'Missing required fields: phone, message',
      });
    }

    const result = await conversationFlow.processInboundCall({
      customerName: customerName || 'Customer',
      phone,
      email,
      company,
      message,
      callType: 'inbound',
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Inbound call test error:', error);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * POST /api/test/conversation
 * Continue a multi-turn conversation
 *
 * Body: {
 *   phone: "+919999999999",
 *   message: "What's the price?"
 * }
 */
router.post('/conversation', async (req, res) => {
  try {
    const { phone, message } = req.body;

    if (!phone || !message) {
      return res.status(400).json({
        error: 'Missing required fields: phone, message',
      });
    }

    // Get lead info
    const pool = require('../config/db');
    const connection = await pool.getConnection();
    const [leads] = await connection.execute('SELECT id, name, company FROM leads WHERE phone = ? LIMIT 1', [phone]);
    connection.release();

    const lead = leads.length > 0 ? leads[0] : null;

    if (!lead) {
      return res.status(404).json({
        error: 'Lead not found. Start with /test/inbound-call first.',
      });
    }

    const result = await conversationFlow.processInboundCall({
      customerName: lead.name,
      phone,
      company: lead.company,
      message,
      callType: 'inbound',
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Conversation test error:', error);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/test/qualified-leads
 * Get all qualified leads for sales follow-up
 */
router.get('/qualified-leads', async (req, res) => {
  try {
    const minScore = req.query.minScore ? parseInt(req.query.minScore) : 60;
    const leads = await leadScoringService.getQualifiedLeads(minScore, 10);

    res.json({
      success: true,
      count: leads.length,
      data: leads,
    });
  } catch (error) {
    console.error('Get qualified leads error:', error);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/test/lead/:phone
 * Get lead details and call history
 */
router.get('/lead/:phone', async (req, res) => {
  try {
    const { phone } = req.params;

    const pool = require('../config/db');
    const connection = await pool.getConnection();
    const [leads] = await connection.execute('SELECT id FROM leads WHERE phone = ? LIMIT 1', [phone]);
    connection.release();

    if (leads.length === 0) {
      return res.status(404).json({
        error: 'Lead not found',
      });
    }

    const leadId = leads[0].id;
    const lead = await leadScoringService.getLeadById(leadId);

    res.json({
      success: true,
      data: lead,
    });
  } catch (error) {
    console.error('Get lead error:', error);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * POST /api/test/clear-conversation
 * Clear conversation history for a new call
 */
router.post('/clear-conversation', (req, res) => {
  conversationFlow.clearHistory();
  res.json({
    success: true,
    message: 'Conversation history cleared',
  });
});

module.exports = router;

