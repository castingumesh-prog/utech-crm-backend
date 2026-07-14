require('dotenv').config();
const axios = require('axios');

const WHATSAPP_API_URL = 'https://graph.instagram.com/v18.0';
const WHATSAPP_BUSINESS_ACCOUNT_ID = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const WHATSAPP_API_TOKEN = process.env.WHATSAPP_API_TOKEN;

/**
 * Send a text message via WhatsApp
 * @param {string} recipientPhone - Customer phone number (with country code, e.g., +91XXXXXXXXXX)
 * @param {string} message - Message text (max 4096 chars)
 * @returns {Promise<{success: boolean, messageId?: string, error?: string}>}
 */
async function sendTextMessage(recipientPhone, message) {
  try {
    const response = await axios.post(
      `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientPhone,
        type: 'text',
        text: {
          preview_url: false,
          body: message,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return {
      success: true,
      messageId: response.data.messages[0].id,
    };
  } catch (error) {
    console.error('WhatsApp send error:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.error?.message || error.message,
    };
  }
}

/**
 * Send a template message via WhatsApp
 * @param {string} recipientPhone - Customer phone number
 * @param {string} templateName - Template name (e.g., "order_confirmation")
 * @param {array} parameters - Template parameters
 * @returns {Promise<{success: boolean, messageId?: string, error?: string}>}
 */
async function sendTemplateMessage(recipientPhone, templateName, parameters = []) {
  try {
    const response = await axios.post(
      `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to: recipientPhone,
        type: 'template',
        template: {
          name: templateName,
          language: {
            code: 'en_US',
          },
          components: [
            {
              type: 'body',
              parameters: parameters.map((param) => ({ type: 'text', text: param })),
            },
          ],
        },
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return {
      success: true,
      messageId: response.data.messages[0].id,
    };
  } catch (error) {
    console.error('WhatsApp template send error:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.error?.message || error.message,
    };
  }
}

/**
 * Send catalogue via WhatsApp (document)
 * @param {string} recipientPhone - Customer phone number
 * @param {string} documentUrl - URL to PDF or image
 * @param {string} caption - Optional caption
 * @returns {Promise<{success: boolean, messageId?: string, error?: string}>}
 */
async function sendCatalogue(recipientPhone, documentUrl, caption = null) {
  try {
    const payload = {
      messaging_product: 'whatsapp',
      to: recipientPhone,
      type: 'document',
      document: {
        link: documentUrl,
      },
    };

    if (caption) {
      payload.document.caption = caption;
    }

    const response = await axios.post(
      `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return {
      success: true,
      messageId: response.data.messages[0].id,
    };
  } catch (error) {
    console.error('WhatsApp catalogue send error:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.error?.message || error.message,
    };
  }
}

/**
 * Send post-call follow-up message
 * @param {string} recipientPhone - Customer phone number
 * @param {object} callData - {productsDiscussed, quotationSent, catalogueSent}
 * @returns {Promise<{success: boolean, messageId?: string}>}
 */
async function sendFollowUpMessage(recipientPhone, callData = {}) {
  const message = `Thank you for contacting U TECH Fire Fighting Safety Equipments!\n\nToday's discussion:\n${
    callData.productsDiscussed
      ? `• Products: ${callData.productsDiscussed.join(', ')}`
      : ''
  }\n${callData.quotationSent ? '• Quotation sent\n' : ''}${
    callData.catalogueSent ? '• Catalogue sent\n' : ''
  }\nFor any additional requirements, simply reply to this WhatsApp.\n\nRegards,\nU TECH Fire Fighting Safety Equipments`;

  return sendTextMessage(recipientPhone, message);
}

/**
 * Mark message as read
 * @param {string} messageId - WhatsApp message ID
 * @returns {Promise<{success: boolean}>}
 */
async function markMessageAsRead(messageId) {
  try {
    await axios.post(
      `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return { success: true };
  } catch (error) {
    console.error('Mark as read error:', error.response?.data || error.message);
    return { success: false };
  }
}

module.exports = {
  sendTextMessage,
  sendTemplateMessage,
  sendCatalogue,
  sendFollowUpMessage,
  markMessageAsRead,
};

