const pool = require('../config/db');
const saveAuditLog = require('../services/saveAuditLog');
const { getPaginationParams, formatPaginatedResponse } = require('../utils/pagination');
const { sendWhatsAppMessage } = require('../services/whatsappService');
const { sendEmail } = require('../services/emailService');

// Create quotation with PDF generation
exports.createQuotation = async (req, res, next) => {
  try {
    const { customer_id, lead_id, quotation_date, items = [], status, send_whatsapp } = req.body;

    if (!items || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Quotation must have at least one item' });
    }

    // Calculate totals from items
    let subtotal = 0;
    let gst_amount = 0;
    items.forEach(item => {
      const lineTotal = Number(item.qty) * Number(item.unit_price);
      subtotal += lineTotal;
      gst_amount += lineTotal * (Number(item.gst_percent || 18) / 100);
    });
    const total_amount = subtotal + gst_amount;

    await pool.query(
      'INSERT INTO sequence_counters (name, val) VALUES (\'quotation\', 1) ON DUPLICATE KEY UPDATE val = val + 1'
    );
    const [[counter]] = await pool.query('SELECT val FROM sequence_counters WHERE name = \'quotation\'');
    const year = new Date().getFullYear();
    const quotation_no = `UT-QT-${year}-${String(counter.val).padStart(6, '0')}`;

    const [result] = await pool.query(
      'INSERT INTO quotations (quotation_no, customer_id, lead_id, quotation_date, subtotal, gst_amount, total_amount, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        quotation_no,
        customer_id,
        lead_id || null,
        quotation_date || new Date(),
        subtotal.toFixed(2),
        gst_amount.toFixed(2),
        total_amount.toFixed(2),
        status || 'DRAFT',
        req.user?.id || null,
      ]
    );

    const quotationId = result.insertId;

    // Save line items
    if (items.length > 0) {
      const itemRows = items.map(item => {
        const lineTotal = Number(item.qty) * Number(item.unit_price);
        return [
          quotationId,
          item.product_id || null,
          item.product_name || 'Custom Item',
          Number(item.qty),
          Number(item.unit_price),
          Number(item.gst_percent || 18),
          lineTotal.toFixed(2),
        ];
      });
      await pool.query(
        'INSERT INTO quotation_items (quotation_id, product_id, product_name, qty, unit_price, gst_percent, total) VALUES ?',
        [itemRows]
      );
    }

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'quotations',
      action: 'CREATE',
      recordId: quotationId,
      newData: { quotation_no, customer_id, total_amount },
    });

    // Fetch customer details for PDF and WhatsApp
    let customer = null;
    try {
      const [[custRow]] = await pool.query(
        'SELECT company_name, mobile, email, address FROM customers WHERE id = ?',
        [customer_id]
      );
      customer = custRow;
    } catch (dbErr) {
      console.error('[PDF] Customer fetch error:', dbErr.message);
    }

    // Generate PDF async
    const { generateBrandedPDF } = require('../services/pdfService');
    generateBrandedPDF('Quotation', {
      no: quotation_no,
      date: new Date().toLocaleDateString(),
      customerName: customer ? customer.company_name : `Customer ID: ${customer_id}`,
      customerMobile: customer ? customer.mobile : 'N/A',
      address: customer ? customer.address : 'N/A',
      items,
      subtotal,
      gst_amount,
      total_amount,
    }).then(({ relativePath }) => {
      pool.query('UPDATE quotations SET pdf_path = ? WHERE id = ?', [relativePath, quotationId]).catch(() => {});
      
      // Send WhatsApp link after PDF is generated
      if ((send_whatsapp || status === 'SENT') && customer && customer.mobile) {
        const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
        const formattedPhone = formatPhone(customer.mobile);
        const pdfLink = `${process.env.BASE_URL || 'http://localhost:5000'}/uploads/${relativePath}`;
        
        const whatsappMsg = `Hi ${customer.company_name}! 📄 Your quotation ${quotation_no} is ready! Total Amount: ₹${total_amount.toLocaleString('en-IN')}. Please review and confirm. Link: ${pdfLink}`;
        sendWhatsAppMessage(formattedPhone, whatsappMsg).catch(err => 
          console.error('[Quotation] WhatsApp send failed:', err.message)
        );
      }
    }).catch(err => console.error('[PDF] Generation error:', err));

    res.status(201).json({ 
      success: true, 
      id: quotationId, 
      quotation_no, 
      total_amount,
      items_count: items.length
    });
  } catch (err) {
    next(err);
  }
};

// Get all quotations with filters
exports.getQuotations = async (req, res, next) => {
  try {
    const { limit, offset, page } = getPaginationParams(req.query);
    const status = req.query.status || null;
    const customerId = req.query.customer_id || null;

    let query = 'SELECT * FROM quotations';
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

    let countQuery = 'SELECT COUNT(*) as total FROM quotations';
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

// Get single quotation with items
exports.getQuotation = async (req, res, next) => {
  try {
    const [[row]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ success: false, message: 'Quotation not found' });
    
    const [items] = await pool.query('SELECT * FROM quotation_items WHERE quotation_id = ?', [req.params.id]);
    
    res.json({ 
      ...row, 
      items,
      subtotal: parseFloat(row.subtotal),
      gst_amount: parseFloat(row.gst_amount),
      total_amount: parseFloat(row.total_amount)
    });
  } catch (err) {
    next(err);
  }
};

// Update quotation status
exports.updateQuotationStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const validStatuses = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'];
    
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ 
        success: false, 
        message: `Status must be one of: ${validStatuses.join(', ')}` 
      });
    }

    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [req.params.id]);
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' });

    await pool.query('UPDATE quotations SET status = ? WHERE id = ?', [status, req.params.id]);

    // Send WhatsApp notification for important status changes
    if ((status === 'ACCEPTED' || status === 'REJECTED') && quotation.customer_id) {
      const [[customer]] = await pool.query(
        'SELECT company_name, mobile FROM customers WHERE id = ?',
        [quotation.customer_id]
      );

      if (customer && customer.mobile) {
        const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
        const formattedPhone = formatPhone(customer.mobile);
        
        const statusMsg = status === 'ACCEPTED' 
          ? `Great news ${customer.company_name}! ✅ Your quotation ${quotation.quotation_no} has been accepted. We'll proceed with the work order.`
          : `Hi ${customer.company_name}, your quotation ${quotation.quotation_no} has been marked as rejected. Please feel free to contact us.`;
        
        sendWhatsAppMessage(formattedPhone, statusMsg).catch(err => 
          console.error('[Quotation] Status WhatsApp failed:', err.message)
        );
      }
    }

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'quotations',
      action: 'STATUS_CHANGE',
      recordId: req.params.id,
      newData: { status },
    });

    res.json({ success: true, message: `Quotation status updated to ${status}` });
  } catch (err) {
    next(err);
  }
};

// Send quotation via WhatsApp and Email
exports.sendQuotation = async (req, res, next) => {
  try {
    const { send_email, send_whatsapp } = req.body;
    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [req.params.id]);
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' });

    const [[customer]] = await pool.query(
      'SELECT company_name, mobile, email FROM customers WHERE id = ?',
      [quotation.customer_id]
    );

    if (!customer) {
      return res.status(400).json({ success: false, message: 'Customer not found' });
    }

    const pdfLink = quotation.pdf_path 
      ? `${process.env.BASE_URL || 'http://localhost:5000'}/uploads/${quotation.pdf_path}`
      : null;

    // Send WhatsApp
    if (send_whatsapp && customer.mobile) {
      const formatPhone = (ph) => ph.startsWith('+') ? ph.replace(/\D/g, '') : ph;
      const formattedPhone = formatPhone(customer.mobile);
      
      const msg = `Hi ${customer.company_name}! 📄 Your quotation ${quotation.quotation_no} is ready!\n\nTotal: ₹${parseFloat(quotation.total_amount).toLocaleString('en-IN')}\n\nPlease review and let us know your feedback.${pdfLink ? `\n\nDownload: ${pdfLink}` : ''}`;
      
      await sendWhatsAppMessage(formattedPhone, msg);
    }

    // Send Email
    if (send_email && customer.email) {
      await sendEmail({
        to: customer.email,
        subject: `Quotation ${quotation.quotation_no} - U TECH Fire & Safety`,
        html: `
          <h2>Quotation ${quotation.quotation_no}</h2>
          <p>Dear ${customer.company_name},</p>
          <p>Please find attached your quotation for our services.</p>
          <p><strong>Total Amount: ₹${parseFloat(quotation.total_amount).toLocaleString('en-IN')}</strong></p>
          ${pdfLink ? `<p><a href="${pdfLink}">Download Quotation PDF</a></p>` : ''}
          <p>Please contact us if you have any questions.</p>
          <p>Best regards,<br/>U TECH Fire & Safety Team</p>
        `,
      });
    }

    // Update status to SENT
    await pool.query('UPDATE quotations SET status = ? WHERE id = ?', ['SENT', req.params.id]);

    res.json({ 
      success: true, 
      message: 'Quotation sent successfully',
      whatsapp_sent: send_whatsapp,
      email_sent: send_email
    });
  } catch (err) {
    next(err);
  }
};

// Delete quotation
exports.deleteQuotation = async (req, res, next) => {
  try {
    const [[quotation]] = await pool.query('SELECT * FROM quotations WHERE id = ?', [req.params.id]);
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' });

    await pool.query('DELETE FROM quotations WHERE id = ?', [req.params.id]);

    await saveAuditLog({
      userId: req.user?.id || null,
      moduleName: 'quotations',
      action: 'DELETE',
      recordId: req.params.id,
    });

    res.json({ success: true, message: 'Quotation deleted successfully' });
  } catch (err) {
    next(err);
  }
};
