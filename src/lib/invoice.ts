import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { Session, Station, AppSettings } from '../types';

export interface InvoiceData {
  customerName: string;
  customerPhone: string;
  pointsEarned: number;
  pointsRedeemed: number;
  loyaltyDiscount: number;
  specialDiscount: number;
  customDiscount: number;
  gameMinutes?: number;
}

export const generateInvoicePDF = async (
  session: Session, 
  station: Station, 
  settings: AppSettings, 
  invoiceData: InvoiceData
): Promise<Blob> => {
  // 80mm receipt width (approx 3.15 inches) for POS thermal printers
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 250] 
  });
  
  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(0, 0, 0); 
  doc.text(settings.cafe_name || 'INVOICE', 40, 15, { align: 'center' });
  
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(0, 0, 0); 
  
  const startDate = new Date(session.start_time);
  const endDate = session.end_time ? new Date(session.end_time) : new Date();
  
  doc.text(`Date: ${startDate.toLocaleDateString()}`, 5, 25);
  doc.text(`Time: ${startDate.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - ${endDate.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}`, 5, 30);
  doc.text(`Customer: ${invoiceData.customerName}`, 5, 35);
  doc.text(`Phone: ${invoiceData.customerPhone}`, 5, 40);
  doc.text(`Station: ${station.name}`, 5, 45);
  
  const currencyStr = settings.currency_symbol === '₹' ? 'Rs.' : (settings.currency_symbol || 'Rs.');

  // Itemize bill
  const tableData: string[][] = [];
  
  // Base cost
  if (session.base_amount && session.base_amount > 0) {
    tableData.push([`Gaming Time (${invoiceData.gameMinutes || '?'} mins)`, '1', `${currencyStr} ${session.base_amount.toFixed(2)}`]);
  }
  
  // Food orders
  if (session.orders && session.orders.length > 0) {
    session.orders.forEach(order => {
      tableData.push([order.name, order.quantity.toString(), `${currencyStr} ${(order.price_at_order * order.quantity).toFixed(2)}`]);
    });
  }
  
  if (invoiceData.loyaltyDiscount > 0) {
    tableData.push([`Loyalty Discount (${invoiceData.pointsRedeemed} pts)`, '1', `- ${currencyStr} ${invoiceData.loyaltyDiscount.toFixed(2)}`]);
  }
  if (invoiceData.specialDiscount > 0) {
    tableData.push(['Special Discount', '1', `- ${currencyStr} ${invoiceData.specialDiscount.toFixed(2)}`]);
  }
  if (invoiceData.customDiscount > 0) {
    tableData.push(['Custom Discount', '1', `- ${currencyStr} ${invoiceData.customDiscount.toFixed(2)}`]);
  }
  
  autoTable(doc, {
    startY: 50,
    margin: { left: 5, right: 5 },
    head: [['Item', 'Qty', 'Amt']],
    body: tableData,
    theme: 'plain',
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold', lineWidth: { bottom: 0.5 } },
    styles: { font: 'helvetica', fontSize: 9, textColor: [0, 0, 0], cellPadding: 1 },
    columnStyles: { 0: { cellWidth: 40 }, 1: { cellWidth: 10, halign: 'center' }, 2: { halign: 'right' } }
  });
  
  let finalY = (doc as any).lastAutoTable.finalY || 50;
  
  doc.setLineWidth(0.5);
  doc.line(5, finalY + 2, 75, finalY + 2);
  
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Total:', 5, finalY + 8);
  doc.text(`${currencyStr} ${session.total_amount.toFixed(2)}`, 75, finalY + 8, { align: 'right' });

  // Payment Breakdown
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  let paymentText = `Paid via: ${(session.payment_mode || 'cash').toUpperCase()}`;
  if (session.payment_mode === 'mixed') {
    paymentText = `Split: ${currencyStr}${session.cash_amount || 0} Cash + ${currencyStr}${session.upi_amount || 0} UPI`;
  } else if (session.payment_mode === 'cash') {
    paymentText = `Paid via: Cash (${currencyStr}${session.total_amount.toFixed(2)})`;
  } else if (session.payment_mode === 'upi') {
    paymentText = `Paid via: UPI / Online (${currencyStr}${session.total_amount.toFixed(2)})`;
  } else if (session.payment_mode === 'wallet') {
    paymentText = `Paid via: Customer Wallet (${currencyStr}${session.total_amount.toFixed(2)})`;
  }
  doc.text(paymentText, 5, finalY + 13);
  
  if (invoiceData.pointsEarned > 0 && settings.loyalty_enabled !== false) {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`+ ${invoiceData.pointsEarned} Loyalty Pts!`, 40, finalY + 20, { align: 'center' });
    
    if (settings.loyalty_expiry_enabled) {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(100, 100, 100);
      doc.text(`(Expires in ${settings.loyalty_expiry_days || 30} days)`, 40, finalY + 24, { align: 'center' });
      doc.setTextColor(0, 0, 0);
      finalY += 28;
    } else {
      finalY += 24;
    }
  } else {
    finalY += 16;
  }
  
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  const footerMsg = settings.invoice_footer_msg || 'Thank you for gaming with us!';
  doc.text(footerMsg, 40, finalY + 6, { align: 'center' });

  let currentY = finalY + 12;

  if (settings.invoice_qr_type && settings.invoice_qr_type !== 'none') {
    try {
      let qrValue = '';
      if (settings.invoice_qr_type === 'upi' && settings.invoice_upi_id) {
        qrValue = `upi://pay?pa=${settings.invoice_upi_id}&pn=${encodeURIComponent(settings.cafe_name || 'Cafe')}&am=${session.total_amount.toFixed(2)}&cu=INR`;
      } else if (settings.invoice_qr_type === 'review' && settings.google_review_url) {
        qrValue = settings.google_review_url;
      }

      if (qrValue) {
        const qrBase64 = await QRCode.toDataURL(qrValue, { errorCorrectionLevel: 'M', margin: 1 });
        doc.addImage(qrBase64, 'PNG', 25, currentY, 30, 30);
        currentY += 32;
        
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        if (settings.invoice_qr_type === 'upi') {
          doc.text('Scan to Pay via UPI', 40, currentY, { align: 'center' });
        } else {
          doc.text('Scan to leave a Review!', 40, currentY, { align: 'center' });
        }
      }
    } catch (e) {
      console.error('Error generating QR for invoice:', e);
    }
  }

  return doc.output('blob');
};

export const generateInvoiceText = (
  session: Session,
  station: Station,
  settings: AppSettings,
  invoiceData: InvoiceData
): string => {
  const cafeName = settings.cafe_name || 'Sara Gaming Zone';
  const currencyStr = settings.currency_symbol || '₹';
  const googleReviewLink = settings.google_review_url || '';

  const lines: string[] = [];
  lines.push(`🎮 *${cafeName} - Tax Invoice*`);
  lines.push(`─────────────────────────────`);
  lines.push(`👤 *Customer:* ${invoiceData.customerName}`);
  lines.push(`🕹️ *Station:* ${station.name}`);
  if (session.num_players) {
    lines.push(`👥 *Players:* ${session.num_players}`);
  }
  if (invoiceData.gameMinutes) {
    lines.push(`⏱️ *Duration:* ${invoiceData.gameMinutes} mins`);
  }
  lines.push(`─────────────────────────────`);
  lines.push(`*ITEMS & CHARGES:*`);
  
  if (session.base_amount && session.base_amount > 0) {
    lines.push(`• Gaming Time (${invoiceData.gameMinutes || '?'} mins): ${currencyStr}${session.base_amount.toFixed(2)}`);
  }
  if (session.orders && session.orders.length > 0) {
    session.orders.forEach(order => {
      lines.push(`• ${order.name} x${order.quantity}: ${currencyStr}${(order.price_at_order * order.quantity).toFixed(2)}`);
    });
  }
  if (invoiceData.loyaltyDiscount > 0) {
    lines.push(`• Loyalty Discount (${invoiceData.pointsRedeemed} pts): -${currencyStr}${invoiceData.loyaltyDiscount.toFixed(2)}`);
  }
  if (invoiceData.specialDiscount > 0) {
    lines.push(`• Special Discount: -${currencyStr}${invoiceData.specialDiscount.toFixed(2)}`);
  }
  if (invoiceData.customDiscount > 0) {
    lines.push(`• Custom Discount: -${currencyStr}${invoiceData.customDiscount.toFixed(2)}`);
  }

  lines.push(`─────────────────────────────`);
  lines.push(`💰 *TOTAL AMOUNT: ${currencyStr}${session.total_amount.toFixed(2)}*`);
  
  if (session.payment_mode === 'mixed') {
    lines.push(`💳 *Payment:* SPLIT (${currencyStr}${session.cash_amount || 0} Cash + ${currencyStr}${session.upi_amount || 0} UPI)`);
  } else if (session.payment_mode === 'cash') {
    lines.push(`💵 *Payment:* CASH (${currencyStr}${session.total_amount.toFixed(2)})`);
  } else if (session.payment_mode === 'upi') {
    lines.push(`📱 *Payment:* UPI / ONLINE (${currencyStr}${session.total_amount.toFixed(2)})`);
  } else if (session.payment_mode === 'wallet') {
    lines.push(`👛 *Payment:* WALLET (${currencyStr}${session.total_amount.toFixed(2)})`);
  } else if (session.payment_mode) {
    lines.push(`💳 *Payment:* ${session.payment_mode.toUpperCase()}`);
  }

  if (invoiceData.pointsEarned > 0 && settings.loyalty_enabled !== false) {
    lines.push(`⭐ *Loyalty Points Earned:* +${invoiceData.pointsEarned} pts`);
  }
  lines.push(`─────────────────────────────`);
  lines.push(settings.invoice_footer_msg || 'Thank you for playing with us!');
  if (googleReviewLink) {
    lines.push(`\n🌟 *Leave us a review:* ${googleReviewLink}`);
  }

  return lines.join('\n');
};

export const generateGroupSplitInvoiceText = (
  station: Station,
  settings: AppSettings,
  share: import('../types').GroupPayerShare,
  totalBill: number,
  totalPlayers: number,
  pointsEarned: number = 0
): string => {
  const cafeName = settings.cafe_name || 'Sara Gaming Zone';
  const currencyStr = settings.currency_symbol || '₹';
  const googleReviewLink = settings.google_review_url || '';

  const lines: string[] = [];
  lines.push(`🎮 *${cafeName} - Group Session Receipt*`);
  lines.push(`─────────────────────────────`);
  lines.push(`👤 *Player:* ${share.customer_name}`);
  lines.push(`🕹️ *Station:* ${station.name} (${totalPlayers} Players Group Tab)`);
  lines.push(`💰 *Total Station Bill:* ${currencyStr}${totalBill.toFixed(2)}`);
  lines.push(`─────────────────────────────`);
  lines.push(`💳 *YOUR SPLIT SHARE:*`);
  lines.push(`• Amount Paid: *${currencyStr}${share.amount.toFixed(2)}*`);
  lines.push(`• Payment Mode: *${share.payment_mode.toUpperCase()}*`);

  if (pointsEarned > 0 && settings.loyalty_enabled !== false) {
    lines.push(`⭐ *Loyalty Points Earned:* +${pointsEarned} pts`);
  }

  lines.push(`─────────────────────────────`);
  lines.push(settings.invoice_footer_msg || 'Thank you for gaming with us!');
  if (googleReviewLink) {
    lines.push(`\n🌟 *Leave us a review:* ${googleReviewLink}`);
  }

  return lines.join('\n');
};
