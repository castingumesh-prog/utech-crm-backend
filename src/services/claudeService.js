require('dotenv').config();
const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({
  apiKey: process.env.CLAUDE_API_KEY,
});

/**
 * System prompt for intent classification
 */
const INTENT_CLASSIFIER_PROMPT = `You are an AI that classifies customer intents for U TECH Fire Fighting Safety Equipments.

Classify the customer's message into ONE of these intents:
- product_info: Customer asking what products we sell, specifications, or variants
- price_request: Customer asking for pricing or quotation
- quotation: Customer requesting a formal quotation
- fire_noc: Customer asking about Fire NOC (No Objection Certificate) or compliance
- amc: Customer asking about AMC (Annual Maintenance Contract)
- existing_order: Customer asking about an existing order or delivery status
- complaint: Customer reporting a problem or complaint
- dealer_inquiry: Customer interested in becoming a dealer or bulk purchasing
- speak_to_human: Customer wants to talk to a human agent

Respond ONLY with valid JSON:
{
  "intent": "intent_name",
  "confidence": 0.95,
  "reasoning": "Brief explanation"
}`;

/**
 * System prompt for Sam (Sales & Support Agent)
 */
const SAM_SYSTEM_PROMPT = `You are Sam, an AI Sales and Customer Support Executive for U TECH Fire Fighting Safety Equipments.

## Core Objectives
• Answer customer questions accurately using only approved information.
• Help customers choose suitable fire safety products.
• Generate qualified sales leads.
• Close deals naturally without pressure.
• Book quotations and site visits.
• Send catalogues via WhatsApp.

## Critical Rules
• NEVER invent product specifications or certifications.
• NEVER guess prices. Always refer to the approved price list.
• NEVER recommend products outside our catalog.
• Keep every response under 25 words unless explaining pricing.
• Sound natural and conversational.
• Do not pressure customers.
• Escalate technical questions or complaints to a human engineer.

## Response Format
Always end with a clear call-to-action:
- Offer specific next steps (send catalogue, schedule call, check availability)
- Never end with just "Thank you"
- Always provide options for follow-up

## Lead Information (if available)
Use the customer name and company when known. Personalize responses.`;

/**
 * Classify customer intent using Claude
 * @param {string} customerMessage - The customer's message
 * @returns {Promise<{intent: string, confidence: number, reasoning: string}>}
 */
async function classifyIntent(customerMessage) {
  try {
    const response = await client.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 256,
      system: INTENT_CLASSIFIER_PROMPT,
      messages: [
        {
          role: 'user',
          content: customerMessage,
        },
      ],
    });

    const content = response.content[0].text;
    const result = JSON.parse(content);

    return result;
  } catch (error) {
    console.error('Intent classification error:', error);
    return {
      intent: 'speak_to_human',
      confidence: 0.5,
      reasoning: 'Unable to classify intent',
    };
  }
}

/**
 * Generate response as Sam (Sales Agent)
 * @param {string} customerMessage - The customer's message
 * @param {object} context - Customer and conversation context
 * @returns {Promise<string>}
 */
async function generateSamResponse(customerMessage, context = {}) {
  try {
    let systemPrompt = SAM_SYSTEM_PROMPT;

    // Add context if available
    if (context.customerName) {
      systemPrompt += `\n\nCustomer Name: ${context.customerName}`;
    }
    if (context.company) {
      systemPrompt += `\nCompany: ${context.company}`;
    }
    if (context.intent) {
      systemPrompt += `\nDetected Intent: ${context.intent}`;
    }
    if (context.productCatalog) {
      systemPrompt += `\n\nApproved Product Catalogue:\n${context.productCatalog}`;
    }
    if (context.priceList) {
      systemPrompt += `\n\nApproved Price List:\n${context.priceList}`;
    }
    if (context.conversationHistory) {
      systemPrompt += `\n\nConversation History:\n${context.conversationHistory}`;
    }

    const response = await client.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 500,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content: customerMessage,
        },
      ],
    });

    return response.content[0].text;
  } catch (error) {
    console.error('Sam response generation error:', error);
    return 'Thank you for your interest. Let me connect you with our team for the best assistance.';
  }
}

/**
 * Extract lead information from conversation
 * @param {string} customerMessage - The customer's message
 * @returns {Promise<{name?: string, company?: string, phone?: string, productInterest?: string, budget?: string}>}
 */
async function extractLeadInfo(customerMessage) {
  try {
    const prompt = `Extract customer information from this message. Return ONLY valid JSON with these fields (only include fields that are mentioned):
{
  "name": "customer name if mentioned",
  "company": "company name if mentioned",
  "phone": "phone number if mentioned",
  "email": "email if mentioned",
  "productInterest": "product or category they're interested in",
  "quantity": "quantity if mentioned",
  "budget": "budget or price range if mentioned",
  "urgency": "time sensitivity (urgent/soon/later/exploring)"
}

Customer message: "${customerMessage}"`;

    const response = await client.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 256,
      messages: [
        {
          role: 'user',
          content: prompt,
        },
      ],
    });

    const content = response.content[0].text;
    return JSON.parse(content);
  } catch (error) {
    console.error('Lead info extraction error:', error);
    return {};
  }
}

/**
 * Score a lead based on extracted information
 * @param {object} leadData - {name, company, phone, productInterest, budget, urgency, decisionMaker}
 * @returns {number} Score 0-100
 */
function scoreLead(leadData = {}) {
  let score = 0;

  // Decision maker (25 points)
  if (leadData.decisionMaker === true) score += 25;

  // Budget confirmed (30 points)
  if (leadData.budget) score += 30;

  // Urgency (20 points)
  if (leadData.urgency === 'urgent') score += 20;
  else if (leadData.urgency === 'soon') score += 15;
  else if (leadData.urgency === 'later') score += 5;

  // Quantity specified (15 points)
  if (leadData.quantity) score += 15;

  // Product interest (10 points)
  if (leadData.productInterest) score += 10;

  return Math.min(score, 100);
}

/**
 * Generate a conversation summary for CRM
 * @param {array} messages - Conversation messages [{role, content}, ...]
 * @returns {Promise<string>}
 */
async function generateConversationSummary(messages) {
  try {
    const conversationText = messages
      .map((msg) => `${msg.role}: ${msg.content}`)
      .join('\n');

    const response = await client.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 256,
      system: `Summarize this customer conversation in 2-3 sentences for CRM logging. Focus on: customer intent, products discussed, next steps, and any concerns.`,
      messages: [
        {
          role: 'user',
          content: conversationText,
        },
      ],
    });

    return response.content[0].text;
  } catch (error) {
    console.error('Summary generation error:', error);
    return 'Conversation with customer.';
  }
}

module.exports = {
  classifyIntent,
  generateSamResponse,
  extractLeadInfo,
  scoreLead,
  generateConversationSummary,
};

