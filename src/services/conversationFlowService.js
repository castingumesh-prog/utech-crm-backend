const claudeService = require('./claudeService');
const whatsappService = require('./whatsappService');
const leadScoringService = require('./leadScoringService');

/**
 * Main conversation flow handler
 * Processes customer message -> intent -> response -> lead tracking -> WhatsApp follow-up
 */
class ConversationFlow {
  constructor() {
    this.conversationHistory = [];
  }

  /**
   * Process a complete inbound call flow
   * @param {object} input - {customerName, phone, email, company, message, callType='inbound'}
   * @returns {Promise<{intent, response, leadId, leadScore, callId, whatsappSent}>}
   */
  async processInboundCall(input) {
    const { customerName, phone, email, company, message, callType = 'inbound' } = input;

    // Step 1: Classify intent
    const intentResult = await claudeService.classifyIntent(message);
    console.log(`[Intent] ${intentResult.intent} (confidence: ${intentResult.confidence})`);

    // Step 2: Extract and upsert lead
    const extractedInfo = await claudeService.extractLeadInfo(message);
    const leadData = {
      name: customerName || extractedInfo.name,
      phone,
      email: email || extractedInfo.email,
      company: company || extractedInfo.company,
      industry: extractedInfo.industry,
      location: extractedInfo.location,
      productInterest: extractedInfo.productInterest,
      quantity: extractedInfo.quantity,
      budget: extractedInfo.budget,
      urgency: extractedInfo.urgency,
      leadSource: callType,
    };

    const leadResult = await leadScoringService.upsertLead(leadData);
    console.log(
      `[Lead] ID: ${leadResult.leadId}, Score: ${leadResult.leadScore}, Created: ${leadResult.created}`
    );

    // Step 3: Generate Sam's response
    const context = {
      customerName: leadData.name,
      company: leadData.company,
      intent: intentResult.intent,
      conversationHistory: this.conversationHistory.map((m) => `${m.role}: ${m.content}`).join('\n'),
    };

    const response = await claudeService.generateSamResponse(message, context);
    console.log(`[Response] ${response.substring(0, 100)}...`);

    // Step 4: Update conversation history
    this.conversationHistory.push({ role: 'user', content: message });
    this.conversationHistory.push({ role: 'assistant', content: response });

    // Step 5: Log the call
    const callResult = await leadScoringService.logCall({
      leadId: leadResult.leadId,
      callType,
      intent: intentResult.intent,
      intentConfidence: intentResult.confidence,
      transcript: message,
      summary: `Intent: ${intentResult.intent}, Products: ${leadData.productInterest || 'Not specified'}`,
      productsDiscussed: leadData.productInterest ? [leadData.productInterest] : [],
      escalated: intentResult.intent === 'speak_to_human' || intentResult.intent === 'complaint',
      escalationReason:
        intentResult.intent === 'speak_to_human' || intentResult.intent === 'complaint'
          ? intentResult.intent
          : null,
    });

    // Step 6: Send WhatsApp follow-up if quotation/catalogue was offered
    let whatsappSent = false;
    if (response.toLowerCase().includes('catalogue') || response.toLowerCase().includes('whatsapp')) {
      const whatsappResult = await whatsappService.sendFollowUpMessage(phone, {
        productsDiscussed: leadData.productInterest ? [leadData.productInterest] : [],
        quotationSent: response.toLowerCase().includes('quotation'),
        catalogueSent: response.toLowerCase().includes('catalogue'),
      });

      whatsappSent = whatsappResult.success;
      console.log(`[WhatsApp] Sent: ${whatsappSent}`);
    }

    // Step 7: Update lead score based on outcomes
    await leadScoringService.updateLeadScore(leadResult.leadId, {
      quotationSent: response.toLowerCase().includes('quotation'),
      whatsappSent,
    });

    return {
      success: true,
      intent: intentResult.intent,
      intentConfidence: intentResult.confidence,
      response,
      leadId: leadResult.leadId,
      leadScore: leadResult.leadScore,
      callId: callResult.callId,
      whatsappSent,
      leadCreated: leadResult.created,
    };
  }

  /**
   * Process a WhatsApp incoming message
   * @param {object} message - {from, text, messageId}
   * @returns {Promise<{response, leadId, callId}>}
   */
  async processWhatsAppMessage(message) {
    const { from: phone, text, messageId } = message;

    // Get lead by phone
    const [leads] = await require('../config/db').getConnection().then((conn) => {
      return conn.execute('SELECT id, name, company FROM leads WHERE phone = ? LIMIT 1', [phone]);
    });

    const leadId = leads.length > 0 ? leads[0].id : null;
    const customerName = leads.length > 0 ? leads[0].name : 'Customer';
    const company = leads.length > 0 ? leads[0].company : null;

    // Process using conversation flow
    const result = await this.processInboundCall({
      customerName,
      phone,
      company,
      message: text,
      callType: 'whatsapp',
    });

    // Send response via WhatsApp
    if (result.success) {
      await whatsappService.sendTextMessage(phone, result.response);
    }

    return result;
  }

  /**
   * Clear conversation history
   */
  clearHistory() {
    this.conversationHistory = [];
  }
}

module.exports = new ConversationFlow();

