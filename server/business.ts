import { formatTextForWhatsApp } from './whatsappFormat.ts';

export type CatalogItemCategory = 'service' | 'product';
export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type OrderStatus = 'awaiting_payment' | 'paid' | 'preparing' | 'completed' | 'cancelled';

export interface BusinessCatalogItem {
  id: string;
  name: string;
  category: CatalogItemCategory;
  price: number;
  description: string;
  durationMin?: number;
  inStock: boolean;
}

export interface BusinessFaqItem {
  id: string;
  question: string;
  keywords: string[];
  answer: string;
}

export interface BusinessProfile {
  enabled: boolean;
  businessName: string;
  tagline: string;
  currency: string;
  operatingHours: string;
  location: string;
  contactPhone: string;
  contactEmail: string;
  paymentInstructions: string;
  bookingEnabled: boolean;
  ordersEnabled: boolean;
  deliveryFee: number;
  taxPercent: number;
  notifyCustomersOnStatusChange: boolean;
  catalog: BusinessCatalogItem[];
  faqs: BusinessFaqItem[];
}

export interface BusinessBooking {
  id: string;
  threadKey: string;
  customerName: string;
  customerPhone: string;
  serviceName: string;
  servicePrice: number;
  date: string;
  time: string;
  notes: string;
  status: BookingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessOrderItem {
  catalogId?: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface BusinessOrder {
  id: string;
  threadKey: string;
  customerName: string;
  customerPhone: string;
  items: BusinessOrderItem[];
  subtotal: number;
  deliveryFee: number;
  taxAmount: number;
  total: number;
  currency: string;
  deliveryAddress: string;
  notes: string;
  status: OrderStatus;
  paymentProofNote?: string;
  createdAt: string;
  updatedAt: string;
}

const VALID_BOOKING_STATUSES = new Set<BookingStatus>([
  'pending',
  'confirmed',
  'completed',
  'cancelled',
]);

const VALID_ORDER_STATUSES = new Set<OrderStatus>([
  'awaiting_payment',
  'paid',
  'preparing',
  'completed',
  'cancelled',
]);

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  GHS: '₵',
  KES: 'KSh ',
  ZAR: 'R',
  CAD: 'CA$',
};

export function createDefaultBusinessProfile(): BusinessProfile {
  return {
    enabled: false,
    businessName: '',
    tagline: '',
    currency: 'NGN',
    operatingHours: 'Mon–Sat: 9:00 AM – 6:00 PM (Closed Sundays)',
    location: '',
    contactPhone: '',
    contactEmail: '',
    paymentInstructions: '',
    bookingEnabled: true,
    ordersEnabled: true,
    deliveryFee: 0,
    taxPercent: 0,
    notifyCustomersOnStatusChange: true,
    catalog: [],
    faqs: [],
  };
}

function cleanStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

function cleanNonNegativeNum(val: unknown, max: number, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.round(num * 100) / 100);
}

export function normalizeBookingStatus(raw: unknown): BookingStatus | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase() as BookingStatus;
  return VALID_BOOKING_STATUSES.has(s) ? s : null;
}

export function normalizeOrderStatus(raw: unknown): OrderStatus | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase() as OrderStatus;
  return VALID_ORDER_STATUSES.has(s) ? s : null;
}

export function formatMoney(amount: number, currency = 'NGN'): string {
  const code = (currency || 'NGN').trim().toUpperCase();
  const sym = CURRENCY_SYMBOLS[code] ?? `${code} `;
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  const hasDecimals = Math.abs(safe % 1) > 0.001;
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${sym}${formatted}`;
}

export function sanitizeBusinessProfile(
  raw: unknown,
  fallback: BusinessProfile = createDefaultBusinessProfile()
): BusinessProfile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const src = raw as Record<string, unknown>;

  const catalog: BusinessCatalogItem[] = Array.isArray(src.catalog)
    ? src.catalog
        .slice(0, 80)
        .map((item, idx): BusinessCatalogItem | null => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
          const it = item as Record<string, unknown>;
          const name = cleanStr(it.name, 80);
          if (!name) return null;
          const category: CatalogItemCategory = it.category === 'product' ? 'product' : 'service';
          const price = cleanNonNegativeNum(it.price, 100_000_000, 0);
          const durationRaw = it.durationMin !== undefined ? Number(it.durationMin) : undefined;
          const durationMin =
            typeof durationRaw === 'number' && Number.isFinite(durationRaw) && durationRaw > 0
              ? Math.min(1440, Math.round(durationRaw))
              : undefined;
          return {
            id: cleanStr(it.id, 64) || `item_${Date.now().toString(36)}_${idx}`,
            name,
            category,
            price,
            description: cleanStr(it.description, 240),
            ...(durationMin ? { durationMin } : {}),
            inStock: it.inStock !== false,
          };
        })
        .filter((x): x is BusinessCatalogItem => x !== null)
    : fallback.catalog;

  const faqs: BusinessFaqItem[] = Array.isArray(src.faqs)
    ? src.faqs
        .slice(0, 60)
        .map((item, idx): BusinessFaqItem | null => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
          const fq = item as Record<string, unknown>;
          const question = cleanStr(fq.question, 160);
          const answer = cleanStr(fq.answer, 600);
          if (!question || !answer) return null;
          const keywords = Array.isArray(fq.keywords)
            ? fq.keywords
                .map((k) => cleanStr(k, 40).toLowerCase())
                .filter(Boolean)
                .slice(0, 15)
            : [];
          return {
            id: cleanStr(fq.id, 64) || `faq_${Date.now().toString(36)}_${idx}`,
            question,
            keywords,
            answer,
          };
        })
        .filter((x): x is BusinessFaqItem => x !== null)
    : fallback.faqs;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : fallback.enabled,
    businessName: cleanStr(src.businessName, 80, fallback.businessName),
    tagline: cleanStr(src.tagline, 140, fallback.tagline),
    currency: cleanStr(src.currency, 6, fallback.currency).toUpperCase() || 'NGN',
    operatingHours: cleanStr(src.operatingHours, 240, fallback.operatingHours),
    location: cleanStr(src.location, 260, fallback.location),
    contactPhone: cleanStr(src.contactPhone, 40, fallback.contactPhone),
    contactEmail: cleanStr(src.contactEmail, 120, fallback.contactEmail),
    paymentInstructions: cleanStr(src.paymentInstructions, 600, fallback.paymentInstructions),
    bookingEnabled:
      typeof src.bookingEnabled === 'boolean' ? src.bookingEnabled : fallback.bookingEnabled,
    ordersEnabled:
      typeof src.ordersEnabled === 'boolean' ? src.ordersEnabled : fallback.ordersEnabled,
    deliveryFee: cleanNonNegativeNum(src.deliveryFee, 10_000_000, fallback.deliveryFee),
    taxPercent: cleanNonNegativeNum(src.taxPercent, 50, fallback.taxPercent),
    notifyCustomersOnStatusChange:
      typeof src.notifyCustomersOnStatusChange === 'boolean'
        ? src.notifyCustomersOnStatusChange
        : fallback.notifyCustomersOnStatusChange,
    catalog,
    faqs,
  };
}

export function findCatalogItem(
  profile: BusinessProfile,
  queryName: string
): BusinessCatalogItem | null {
  const target = queryName.trim().toLowerCase();
  if (!target) return null;
  const exact = profile.catalog.find((c) => c.name.trim().toLowerCase() === target);
  if (exact) return exact;
  return (
    profile.catalog.find(
      (c) =>
        c.name.toLowerCase().includes(target) || target.includes(c.name.toLowerCase())
    ) ?? null
  );
}

export function calculateOrderTotals(
  rawItems: Array<{ catalogId?: string; name: string; unitPrice: number; quantity: number }>,
  deliveryFee = 0,
  taxPercent = 0
): {
  items: BusinessOrderItem[];
  subtotal: number;
  deliveryFee: number;
  taxAmount: number;
  total: number;
} {
  const items: BusinessOrderItem[] = [];
  let subtotal = 0;

  for (const item of rawItems) {
    const qty = Math.floor(Number(item.quantity));
    const unitPrice = Number(item.unitPrice);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 500) continue;
    if (!Number.isFinite(unitPrice) || unitPrice < 0) continue;
    const lineTotal = Math.round(unitPrice * qty * 100) / 100;
    subtotal += lineTotal;
    items.push({
      ...(item.catalogId ? { catalogId: item.catalogId } : {}),
      name: item.name.trim().slice(0, 80),
      unitPrice: Math.round(unitPrice * 100) / 100,
      quantity: qty,
      lineTotal,
    });
  }

  subtotal = Math.round(subtotal * 100) / 100;
  const safeDelivery = items.length > 0 ? cleanNonNegativeNum(deliveryFee, 10_000_000, 0) : 0;
  const safeTaxPct = cleanNonNegativeNum(taxPercent, 50, 0);
  const taxAmount = Math.round(subtotal * (safeTaxPct / 100) * 100) / 100;
  const total = Math.round((subtotal + safeDelivery + taxAmount) * 100) / 100;

  return { items, subtotal, deliveryFee: safeDelivery, taxAmount, total };
}

export function findMatchingBusinessFaq(
  incomingText: string,
  profile: BusinessProfile
): BusinessFaqItem | null {
  if (!profile.enabled || profile.faqs.length === 0) return null;
  const lower = incomingText.toLowerCase().trim();
  if (!lower) return null;

  for (const faq of profile.faqs) {
    if (faq.keywords.some((kw) => kw.length >= 2 && lower.includes(kw))) {
      return faq;
    }
    const qLower = faq.question.toLowerCase().replace(/[?!.]/g, '').trim();
    if (qLower.length >= 6 && lower.includes(qLower)) {
      return faq;
    }
  }
  return null;
}

/**
 * Core human warmth & emotional intelligence directive applied across replies so the bot feels
 * genuinely human, expressive, empathetic, and natural — never stiff or scripted.
 */
export function buildHumanEmotionDirective(): string {
  return [
    'HUMAN PRESENCE & EMOTIONAL INTELLIGENCE:',
    '- Talk like a real, warm, emotionally aware human being — never like a stiff menu, script, or corporate chatbot.',
    '- Feel and mirror the mood naturally: share genuine excitement when someone shares good news or places an order ("Love that!"), show real empathy and calm care when they sound stressed, annoyed, or rushed ("Ah, I hear you — let me sort that out fast"), laugh lightly at jokes, and stay kind and patient when they are confused.',
    '- Use natural everyday phrasing, contractions ("I\'m", "we\'ll", "you\'re", "can\'t"), gentle warmth, and occasional human reactions ("Honestly", "Got you!", "No worries at all", "That makes total sense").',
    '- Vary your openings naturally so you never repeat the same robotic greeting or sign-off.',
    '- Even when being warm and expressive, keep facts, prices, dates, totals, and policies 100% accurate — never let emotion cause you to invent promises.',
  ].join('\n');
}

export function hasActiveBusinessData(profile: BusinessProfile): boolean {
  return Boolean(
    profile.enabled ||
      profile.businessName.trim() ||
      profile.catalog.length > 0 ||
      profile.faqs.length > 0 ||
      profile.paymentInstructions.trim()
  );
}

/**
 * Builds the verified business automation prompt block so Customer Support FAQs,
 * Booking/Appointments, and Sales/Order Management stay accurate and grounded.
 */
export function buildBusinessSystemPrompt(profile: BusinessProfile): string {
  if (!hasActiveBusinessData(profile)) return '';

  const lines: string[] = [
    'LOCAL BUSINESS AUTOMATION (VERIFIED DATA — NEVER FABRICATE):',
    profile.businessName ? `- Business Name: ${profile.businessName}` : '',
    profile.tagline ? `- About: ${profile.tagline}` : '',
    profile.operatingHours ? `- Operating Hours: ${profile.operatingHours}` : '',
    profile.location ? `- Exact Location / Address: ${profile.location}` : '',
    profile.contactPhone ? `- Contact Phone: ${profile.contactPhone}` : '',
    profile.contactEmail ? `- Contact Email: ${profile.contactEmail}` : '',
    `- Currency: ${profile.currency}`,
    profile.deliveryFee > 0
      ? `- Standard Delivery Fee: ${formatMoney(profile.deliveryFee, profile.currency)}`
      : '',
    profile.taxPercent > 0 ? `- Tax Rate: ${profile.taxPercent}%` : '',
  ].filter(Boolean);

  if (profile.catalog.length > 0) {
    lines.push('- Services & Products Catalog (exact verified prices):');
    for (const item of profile.catalog) {
      const stockNote = item.inStock ? '' : ' [OUT OF STOCK]';
      const durNote = item.durationMin ? ` (${item.durationMin} min)` : '';
      const descNote = item.description ? ` — ${item.description}` : '';
      lines.push(
        `  • [${item.category}] ${item.name}: ${formatMoney(item.price, profile.currency)}${durNote}${stockNote}${descNote}`
      );
    }
  } else {
    lines.push(
      '- Services & Products Catalog: Not yet listed. If a customer asks for an unlisted price, politely say you will confirm with the team and never invent a price.'
    );
  }

  if (profile.faqs.length > 0) {
    lines.push('- Business FAQs (answer accurately from these):');
    for (const faq of profile.faqs) {
      lines.push(`  • Q: ${faq.question} -> A: ${faq.answer}`);
    }
  }

  if (profile.paymentInstructions) {
    lines.push(`- Payment & Checkout Instructions:\n  ${profile.paymentInstructions}`);
  } else {
    lines.push(
      '- Payment & Checkout Instructions: Not yet configured. After summarizing an order total, warmly let the customer know you will share payment details shortly.'
    );
  }

  lines.push('CUSTOMER FLOWS:');
  lines.push(
    '1. FAQ & Support: Answer operating hours, pricing, location, contact details, and service/product questions warmly and directly from the verified details above. If something isn\'t listed, be honest and offer to check with the owner.'
  );
  if (profile.bookingEnabled) {
    lines.push(
      '2. Booking & Appointments: When a customer wants to book an appointment, warmly gather: (a) their name, (b) service type, (c) preferred date, and (d) preferred time. As soon as all 4 are provided, call create_booking to record it and confirm with the real booking ID returned!'
    );
  }
  if (profile.ordersEnabled) {
    lines.push(
      '3. Sales & Orders: When a customer wants to buy/order products or services, confirm the exact item names, quantities, their name, and delivery address (if delivery is needed). Then call create_order so the server calculates the exact verified total, saves the order, and gives you the real Order ID. Share the warm itemized summary, total, and payment instructions smoothly so checkout feels effortless!'
    );
  }
  lines.push(
    '4. Existing Orders/Bookings: If the customer asks about their own booking or order status, call lookup_customer_requests.'
  );

  return lines.join('\n');
}

export function formatCatalogForWhatsApp(profile: BusinessProfile): string {
  const title = profile.businessName || 'Our Shop & Services';
  if (profile.catalog.length === 0) {
    return formatTextForWhatsApp(
      `*${title}*\nWe haven't added our catalog yet — send a quick message and I'll be happy to help you with pricing and availability!`
    );
  }

  const services = profile.catalog.filter((c) => c.category === 'service');
  const products = profile.catalog.filter((c) => c.category === 'product');
  const parts: string[] = [`*${title}*`];
  if (profile.tagline) parts.push(profile.tagline);

  if (services.length > 0) {
    parts.push('\n*Services:*');
    for (const s of services) {
      const dur = s.durationMin ? ` (${s.durationMin} min)` : '';
      const stock = s.inStock ? '' : ' _(Unavailable)_';
      parts.push(`• *${s.name}* — ${formatMoney(s.price, profile.currency)}${dur}${stock}`);
    }
  }
  if (products.length > 0) {
    parts.push('\n*Products:*');
    for (const p of products) {
      const stock = p.inStock ? '' : ' _(Out of stock)_';
      parts.push(`• *${p.name}* — ${formatMoney(p.price, profile.currency)}${stock}`);
    }
  }
  if (profile.operatingHours) parts.push(`\nHours: ${profile.operatingHours}`);
  if (profile.location) parts.push(`Location: ${profile.location}`);
  parts.push('\nJust reply with what you\'d like to book or order — I\'ve got you! 😊');
  return formatTextForWhatsApp(parts.join('\n'));
}

export function formatFaqsForWhatsApp(profile: BusinessProfile): string {
  const title = profile.businessName || 'Business';
  const lines: string[] = [`*${title} — Quick Answers*`];
  if (profile.operatingHours) lines.push(`• *Hours:* ${profile.operatingHours}`);
  if (profile.location) lines.push(`• *Location:* ${profile.location}`);
  if (profile.contactPhone) lines.push(`• *Phone:* ${profile.contactPhone}`);
  if (profile.contactEmail) lines.push(`• *Email:* ${profile.contactEmail}`);
  for (const faq of profile.faqs.slice(0, 10)) {
    lines.push(`\n*${faq.question}*\n${faq.answer}`);
  }
  if (lines.length === 1) {
    lines.push("Ask me anything — hours, prices, bookings, or orders — and I'll help right away!");
  }
  return formatTextForWhatsApp(lines.join('\n'));
}

export interface PaymentReceiptAnalysis {
  isPaymentReceipt: boolean;
  amount: number | null;
  currency: string;
  reference: string;
  senderName: string;
  recipientName: string;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

export interface ReceiptVerificationVerdict {
  matchesAmount: boolean;
  expectedAmount: number;
  detectedAmount: number | null;
  proofNote: string;
  statusLabel: string;
}

/**
 * Parses structured JSON returned by Gemini vision when inspecting a customer image for payment proof.
 */
export function parsePaymentReceiptAnalysis(rawText: string): PaymentReceiptAnalysis {
  const empty: PaymentReceiptAnalysis = {
    isPaymentReceipt: false,
    amount: null,
    currency: '',
    reference: '',
    senderName: '',
    recipientName: '',
    confidence: 'low',
    notes: '',
  };
  if (!rawText || typeof rawText !== 'string') return empty;
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const amtRaw = parsed.amount;
    const amountNum =
      typeof amtRaw === 'number' && Number.isFinite(amtRaw) && amtRaw > 0
        ? Math.round(amtRaw * 100) / 100
        : typeof amtRaw === 'string'
        ? (() => {
            const stripped = amtRaw.replace(/[^\d.]/g, '');
            const n = Number.parseFloat(stripped);
            return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
          })()
        : null;
    const confRaw = String(parsed.confidence || '').toLowerCase();
    const confidence: 'high' | 'medium' | 'low' =
      confRaw === 'high' ? 'high' : confRaw === 'medium' ? 'medium' : 'low';

    return {
      isPaymentReceipt: Boolean(parsed.isPaymentReceipt),
      amount: amountNum,
      currency: cleanStr(parsed.currency, 8).toUpperCase(),
      reference: cleanStr(parsed.reference, 80),
      senderName: cleanStr(parsed.senderName, 80),
      recipientName: cleanStr(parsed.recipientName, 80),
      confidence,
      notes: cleanStr(parsed.notes, 200),
    };
  } catch {
    return empty;
  }
}

export function evaluateReceiptAgainstOrder(
  analysis: PaymentReceiptAnalysis,
  order: BusinessOrder
): ReceiptVerificationVerdict {
  const expectedAmount = Math.round(order.total * 100) / 100;
  const detectedAmount = analysis.amount;
  const tolerance = Math.max(1, expectedAmount * 0.01);
  const matchesAmount =
    detectedAmount !== null && Math.abs(detectedAmount - expectedAmount) <= tolerance;

  const statusLabel =
    detectedAmount === null
      ? 'Amount unreadable — please check image'
      : matchesAmount
      ? 'Amount matches order total'
      : `Amount mismatch (${formatMoney(detectedAmount, order.currency)} vs ${formatMoney(expectedAmount, order.currency)})`;

  const noteParts = [
    `Receipt sent (${analysis.confidence} confidence)`,
    detectedAmount !== null
      ? `Detected: ${formatMoney(detectedAmount, analysis.currency || order.currency)}`
      : 'Amount not clearly readable',
    analysis.reference ? `Ref: ${analysis.reference}` : '',
    analysis.senderName ? `From: ${analysis.senderName}` : '',
    matchesAmount ? 'Matches total' : 'Needs manual check',
  ].filter(Boolean);

  return {
    matchesAmount,
    expectedAmount,
    detectedAmount,
    proofNote: noteParts.join(' · ').slice(0, 280),
    statusLabel,
  };
}

export function buildPaymentReceiptOwnerAlert(
  order: BusinessOrder,
  analysis: PaymentReceiptAnalysis,
  verdict: ReceiptVerificationVerdict
): string {
  const lines = [
    `*Payment Receipt Received — ${order.id}*`,
    `Customer: ${order.customerName}${order.customerPhone ? ` (+${order.customerPhone})` : ''}`,
    `Expected total: ${formatMoney(order.total, order.currency)}`,
    verdict.detectedAmount !== null
      ? `Receipt amount: ${formatMoney(verdict.detectedAmount, analysis.currency || order.currency)}`
      : 'Receipt amount: Could not read clearly',
    `Check: ${verdict.statusLabel}`,
    analysis.reference ? `Ref: ${analysis.reference}` : '',
    analysis.senderName ? `Sender: ${analysis.senderName}` : '',
    analysis.recipientName ? `Recipient: ${analysis.recipientName}` : '',
    '',
    'Open the *Business* tab in your dashboard to confirm and mark Paid.',
  ].filter(Boolean);
  return formatTextForWhatsApp(lines.join('\n'));
}

export function buildPaymentReceiptCustomerReply(
  order: BusinessOrder,
  analysis: PaymentReceiptAnalysis,
  verdict: ReceiptVerificationVerdict
): string {
  const firstName = order.customerName.trim().split(/\s+/)[0] || 'there';
  if (verdict.matchesAmount) {
    return formatTextForWhatsApp(
      `Got your payment receipt, ${firstName}! Thank you so much 😊\n\nI can see *${formatMoney(
        verdict.detectedAmount!,
        analysis.currency || order.currency
      )}* for order *${order.id}*${
        analysis.reference ? ` (Ref: ${analysis.reference})` : ''
      }. I've flagged the team to double-check and confirm it shortly — we'll update you right here!`
    );
  }
  return formatTextForWhatsApp(
    `Thanks for sending that screenshot, ${firstName}! 🙏\n\nI've attached it to order *${order.id}* (expected total: *${formatMoney(
      order.total,
      order.currency
    )}*) and let the owner know to take a quick look and confirm it for you.`
  );
}

export function buildBookingStatusCustomerMessage(
  booking: BusinessBooking,
  profile: BusinessProfile
): string | null {
  const firstName = booking.customerName.trim().split(/\s+/)[0] || 'there';
  const biz = profile.businessName.trim() || 'our team';
  const when = `${booking.date} at ${booking.time}`;
  const loc = profile.location.trim() ? `\nLocation: ${profile.location.trim()}` : '';

  switch (booking.status) {
    case 'confirmed':
      return formatTextForWhatsApp(
        `Great news, ${firstName}! Your appointment with *${biz}* is confirmed 😊\n\n• *Booking ID:* ${booking.id}\n• *Service:* ${booking.serviceName}\n• *When:* ${when}${loc}\n\nWe're looking forward to seeing you — just message us if anything changes!`
      );
    case 'completed':
      return formatTextForWhatsApp(
        `Thank you so much for visiting *${biz}*, ${firstName}! It was lovely having you for your *${booking.serviceName}* (${booking.id}).\n\nWe hope you loved it — reach out anytime you'd like to book again!`
      );
    case 'cancelled':
      return formatTextForWhatsApp(
        `Hi ${firstName}, just letting you know your booking *${booking.id}* for *${booking.serviceName}* (${when}) has been cancelled.\n\nNo worries at all — if you'd like to reschedule whenever it suits you, just send us a message and we'll happily sort you out!`
      );
    default:
      return null;
  }
}

export function buildOrderStatusCustomerMessage(
  order: BusinessOrder,
  profile: BusinessProfile
): string | null {
  const firstName = order.customerName.trim().split(/\s+/)[0] || 'there';
  const biz = profile.businessName.trim() || 'our team';
  const total = formatMoney(order.total, order.currency);

  switch (order.status) {
    case 'paid':
      return formatTextForWhatsApp(
        `Payment confirmed, ${firstName}! Thank you so much for supporting *${biz}* 🙌\n\nWe've received *${total}* for order *${order.id}* and we're getting things ready for you right away. We'll keep you posted!`
      );
    case 'preparing':
      return formatTextForWhatsApp(
        `Quick update, ${firstName} — we're actively preparing your order *${order.id}* (*${total}*) right now! ✨\n\nI'll let you know as soon as it's ready or on the way.`
      );
    case 'completed':
      return formatTextForWhatsApp(
        `Your order *${order.id}* (*${total}*) is now complete! Thanks a ton for choosing *${biz}*, ${firstName} 😊\n\nWe'd love to hear how everything went — feel free to message us anytime!`
      );
    case 'cancelled':
      return formatTextForWhatsApp(
        `Hi ${firstName}, just a heads-up that order *${order.id}* (*${total}*) has been cancelled.\n\nIf that was a mistake or you'd like to reorder or sort out a refund question, just reply right here and I'll help you straight away.`
      );
    default:
      return null;
  }
}

/**
 * Safely escapes a single CSV cell and prevents Excel/Sheets formula injection.
 */
export function csvEscapeCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildOrdersCsv(orders: BusinessOrder[]): string {
  const headers = [
    'Order ID',
    'Status',
    'Customer Name',
    'Customer Phone',
    'Items',
    'Subtotal',
    'Delivery Fee',
    'Tax Amount',
    'Total',
    'Currency',
    'Delivery Address',
    'Payment Proof',
    'Notes',
    'Created At',
    'Updated At',
  ];
  const rows = orders.map((o) =>
    [
      o.id,
      o.status,
      o.customerName,
      o.customerPhone,
      o.items.map((i) => `${i.quantity}x ${i.name}`).join('; '),
      o.subtotal,
      o.deliveryFee,
      o.taxAmount,
      o.total,
      o.currency,
      o.deliveryAddress,
      o.paymentProofNote || '',
      o.notes,
      o.createdAt,
      o.updatedAt,
    ]
      .map(csvEscapeCell)
      .join(',')
  );
  return [headers.map(csvEscapeCell).join(','), ...rows].join('\n');
}

export function buildBookingsCsv(bookings: BusinessBooking[]): string {
  const headers = [
    'Booking ID',
    'Status',
    'Customer Name',
    'Customer Phone',
    'Service',
    'Service Price',
    'Date',
    'Time',
    'Notes',
    'Created At',
    'Updated At',
  ];
  const rows = bookings.map((b) =>
    [
      b.id,
      b.status,
      b.customerName,
      b.customerPhone,
      b.serviceName,
      b.servicePrice,
      b.date,
      b.time,
      b.notes,
      b.createdAt,
      b.updatedAt,
    ]
      .map(csvEscapeCell)
      .join(',')
  );
  return [headers.map(csvEscapeCell).join(','), ...rows].join('\n');
}

export function sanitizeBookingsArray(raw: unknown): BusinessBooking[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 200)
    .map((item): BusinessBooking | null => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const b = item as Record<string, unknown>;
      const id = cleanStr(b.id, 64);
      const customerName = cleanStr(b.customerName, 80);
      const serviceName = cleanStr(b.serviceName, 100);
      const status = normalizeBookingStatus(b.status) ?? 'pending';
      if (!id || !customerName || !serviceName) return null;
      const nowIso = new Date().toISOString();
      return {
        id,
        threadKey: cleanStr(b.threadKey, 120),
        customerName,
        customerPhone: cleanStr(b.customerPhone, 32),
        serviceName,
        servicePrice: cleanNonNegativeNum(b.servicePrice, 100_000_000, 0),
        date: cleanStr(b.date, 40),
        time: cleanStr(b.time, 40),
        notes: cleanStr(b.notes, 300),
        status,
        createdAt: cleanStr(b.createdAt, 40) || nowIso,
        updatedAt: cleanStr(b.updatedAt, 40) || nowIso,
      };
    })
    .filter((x): x is BusinessBooking => x !== null);
}

export function sanitizeOrdersArray(raw: unknown): BusinessOrder[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 200)
    .map((item): BusinessOrder | null => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const o = item as Record<string, unknown>;
      const id = cleanStr(o.id, 64);
      const customerName = cleanStr(o.customerName, 80);
      const status = normalizeOrderStatus(o.status) ?? 'awaiting_payment';
      if (!id || !customerName || !Array.isArray(o.items)) return null;
      const items: BusinessOrderItem[] = o.items
        .slice(0, 40)
        .map((it): BusinessOrderItem | null => {
          if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
          const x = it as Record<string, unknown>;
          const name = cleanStr(x.name, 80);
          const qty = Math.floor(Number(x.quantity));
          const unitPrice = cleanNonNegativeNum(x.unitPrice, 100_000_000, 0);
          if (!name || !Number.isFinite(qty) || qty <= 0 || qty > 500) return null;
          return {
            ...(typeof x.catalogId === 'string' && x.catalogId.trim()
              ? { catalogId: cleanStr(x.catalogId, 64) }
              : {}),
            name,
            unitPrice,
            quantity: qty,
            lineTotal: cleanNonNegativeNum(x.lineTotal, 100_000_000_000, unitPrice * qty),
          };
        })
        .filter((x): x is BusinessOrderItem => x !== null);
      if (items.length === 0) return null;
      const nowIso = new Date().toISOString();
      const paymentProofNote = cleanStr(o.paymentProofNote, 280);
      return {
        id,
        threadKey: cleanStr(o.threadKey, 120),
        customerName,
        customerPhone: cleanStr(o.customerPhone, 32),
        items,
        subtotal: cleanNonNegativeNum(o.subtotal, 100_000_000_000, 0),
        deliveryFee: cleanNonNegativeNum(o.deliveryFee, 10_000_000, 0),
        taxAmount: cleanNonNegativeNum(o.taxAmount, 100_000_000_000, 0),
        total: cleanNonNegativeNum(o.total, 100_000_000_000, 0),
        currency: cleanStr(o.currency, 8).toUpperCase() || 'NGN',
        deliveryAddress: cleanStr(o.deliveryAddress, 240),
        notes: cleanStr(o.notes, 300),
        status,
        ...(paymentProofNote ? { paymentProofNote } : {}),
        createdAt: cleanStr(o.createdAt, 40) || nowIso,
        updatedAt: cleanStr(o.updatedAt, 40) || nowIso,
      };
    })
    .filter((x): x is BusinessOrder => x !== null);
}

