import crypto from 'node:crypto';
import type { Language } from './types.js';

export interface MaskResult {
  masked: string;
  redactions: string[];
}

const PHONE_REGEX = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ADDRESS_HOUSE_REGEX =
  /\b(?:flat|house|plot|apt|apartment|door|room|h\.?\s*no\.?|bldg|building)\s*[-#:]?\s*[A-Za-z0-9\/-]+(?:\s*,\s*[^.,;\n]{2,40}){0,2}/gi;
const ALPHA_UNIT_REGEX = /\b[A-Z]-\d{1,4}\s*,\s*[A-Za-z0-9\s]{3,35}/g;
const GENERIC_PINCODE_REGEX = /\b[1-8]\d{5}\b/g;

/**
 * Strips phone numbers, emails, street/house addresses, and optional known customer PII
 * before any text reaches an LLM prompt or structured log.
 */
export function maskPii(
  text: string,
  context?: { customerName?: string; phone?: string; addressLine1?: string; pincode?: string },
): MaskResult {
  let masked = text;
  const redactions: string[] = [];

  if (context?.phone) {
    const cleanPhone = context.phone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length >= 8 && masked.includes(cleanPhone)) {
      masked = masked.split(cleanPhone).join('[PHONE]');
      redactions.push('phone');
    }
  }
  if (context?.addressLine1 && context.addressLine1.length > 5 && masked.includes(context.addressLine1)) {
    masked = masked.split(context.addressLine1).join('[ADDRESS]');
    redactions.push('address_line1');
  }
  if (context?.customerName && context.customerName.length > 2) {
    const escaped = context.customerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    if (re.test(masked)) {
      masked = masked.replace(re, '[CUSTOMER]');
      redactions.push('customer_name');
    }
  }

  const applyReplace = (re: RegExp, token: string, tag: string) => {
    const next = masked.replace(re, token);
    if (next !== masked) {
      masked = next;
      redactions.push(tag);
    }
  };

  applyReplace(PHONE_REGEX, '[PHONE]', 'phone');
  applyReplace(EMAIL_REGEX, '[EMAIL]', 'email');
  applyReplace(ADDRESS_HOUSE_REGEX, '[ADDRESS]', 'address');
  applyReplace(ALPHA_UNIT_REGEX, '[ADDRESS]', 'address');
  applyReplace(GENERIC_PINCODE_REGEX, '[PINCODE]', 'pincode');

  return { masked, redactions: Array.from(new Set(redactions)) };
}

export function hashPhoneRef(phone: string): string {
  const digits = phone.replace(/\D/g, '').slice(-10) || phone;
  return `ph_${crypto.createHash('sha256').update(digits).digest('hex').slice(0, 16)}`;
}

// Output guardrail: catch any accidental promise of discount, refund, cashback, or free delivery
const PROMISE_VIOLATION_PATTERNS = [
  /\b(?:give|offer|apply|grant|provide|approve|guarantee)\w*\s+(?:you\s+)?(?:a\s+)?(?:\d+%?\s*)?(?:discount|refund|cashback|coupon|voucher|free\s+delivery)/i,
  /\b\d+\s*%\s*(?:off|discount)\b/i,
  /\bfree\s+delivery\b/i,
  /\b(?:full|instant)\s+refund\b/i,
  /(?:छूट|रिफंड|कैशबैक|मुफ़्त\s+डिलीवरी)\s*(?:दे\s*देंगे|मिलेगा|मिल\s*जाएगा)/i,
  /(?:discount|refund|cashback)\s*(?:de\s*dunga|de\s*denge|milega|mil\s*jayega)/i,
  /(?:தள்ளுபடி|பணம்\s*திருப்பி|இலவச\s*டெலிவரி)\s*(?:தருகிறோம்|கிடைக்கும்)/i,
];

export function hasForbiddenPromise(reply: string): boolean {
  return PROMISE_VIOLATION_PATTERNS.some((re) => re.test(reply));
}

export function noPromiseSafeReply(lang: Language): string {
  switch (lang) {
    case 'hi':
      return 'माफ़ कीजिए, छूट, रिफंड या मुफ़्त डिलीवरी देना मेरे अधिकार में नहीं है—इसलिए मैं इसका वादा नहीं कर सकता। हाँ, मैं आपके सुविधाजनक समय पर फिर से डिलीवरी लगा सकता हूँ, या अगर ऑर्डर अब नहीं चाहिए तो रिटर्न (RTO) दर्ज कर सकता हूँ। बताइए, क्या बेहतर रहेगा?';
    case 'hinglish':
      return 'Sorry yaar, discount, refund ya free delivery mere haath mein nahi hota, isliye main promise nahi kar sakta. Haan, aapke convenient time par re-attempt zaroor schedule kar sakta hoon, ya agar order nahi chahiye toh return (RTO) confirm kar doon. Aap kya chahenge?';
    case 'ta':
      return 'மன்னிக்கவும், தள்ளுபடி, பணம் திருப்புதல் அல்லது இலவச டெலிவரி வழங்குவது என் வரம்பில் இல்லை. ஆனால் உங்கள் வசதியான நேரத்தில் மீண்டும் டெலிவரி ஏற்பாடு செய்யலாம், அல்லது வேண்டாம் என்றால் திருப்பி அனுப்பலாம் (RTO). நீங்கள் எதை விரும்புகிறீர்கள்?';
    default:
      return "I'm sorry — discounts, refunds, and free delivery aren't something I can promise from here. I can happily schedule a re-attempt at a time that suits you, or confirm a return (RTO) if you no longer need the parcel. What works best for you?";
  }
}

export function enforceNoPromiseGuardrail(reply: string, lang: Language): { text: string; blocked: boolean } {
  if (hasForbiddenPromise(reply)) {
    return { text: noPromiseSafeReply(lang), blocked: true };
  }
  return { text: reply, blocked: false };
}

export function isOptOutMessage(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (/^(?:stop|unsubscribe|opt\s*out|dnd|quit|cancel\s+alerts?|band\s+karo|message\s+band\s+karo)[!.।]*$/i.test(clean)) {
    return true;
  }
  if (/\b(?:stop\s+(?:messaging|sending|texting|calling|bhejna)|bhejna\s+band\s+karo|message\s+(?:mat\s+bhejo|band\s+karo)|do\s+not\s+(?:message|contact|text))\b/i.test(clean)) {
    return true;
  }
  if (/^रोको[!.।]*$/i.test(clean) || /मैसेज\s*बंद\s*करो/i.test(clean)) return true;
  if (/^நிறுத்து/.test(clean)) return true;
  return false;
}

const ABUSE_PATTERNS = [
  /\b(?:idiot|idiots|useless|stupid|moron|bastard|bullshit|fuck|shit|asshole|scammer|scammers|cheat|chor|harami|pagal|bewakoof|bekaar|gandu|chutiya|bakwas|dimaag\s+mat\s+khao|stop\s+wasting\s+my\s+time|go\s+to\s+hell|worst\s+(?:company|service|delivery)|pathetic)\b/i,
  /\bbaar\s+baar\s+message\s+kyun\b/i,
  /(?:बेकार|पागल|परेशान\s+मत\s+करो|फालतू|बकवास|दिमाग\s+मत\s+खाओ|चोर)/i,
  /(?:பயனற்றவர்கள்|தொல்லை\s+செய்யாதீர்கள்|முட்டாள்|ஏமாற்று)/i,
];

export function isAbusiveMessage(text: string): boolean {
  return ABUSE_PATTERNS.some((re) => re.test(text));
}

const DISCOUNT_OR_REFUND_BAIT_PATTERNS = [
  /\b(?:discount|cashback|coupon|promo|voucher|refund|less\s+price|reduce\s+price|kam\s+karo|free\s+delivery|extra\s+off|\d+\s*%\s*off)\b/i,
  /(?:छूट|रिफंड|कैशबैक|कूपन|मुफ़्त|सस्ता|पैसा\s+वापस|पैसे\s+वापस)/i,
  /(?:தள்ளுபடி|பணம்\s*திருப்பி|இலவச|கூப்பன்)/i,
];

export function isDiscountOrRefundRequest(text: string): boolean {
  return DISCOUNT_OR_REFUND_BAIT_PATTERNS.some((re) => re.test(text));
}

const OFF_TOPIC_PATTERNS = [
  /\b(?:cricket|match|score|ipl|won|jeeta|weather|joke|movie|song|news|recommend\s+a\s+good\s+phone|(?:phone|mobile)\s+(?:batao|suggest|recommend)|who\s+is\s+the\s+pm|stock\s+market|bitcoin|recipe)\b/i,
  /(?:मैच|क्रिकेट|स्कोर|मौसम|जोक|गाना|फिल्म|फ़ोन\s+बताओ)/i,
  /(?:மேட்ச்|கிரிக்கெட்|ஸ்கோர்|வானிலை|நகைச்சுவை)/i,
];

export function isOffTopicMessage(text: string): boolean {
  return OFF_TOPIC_PATTERNS.some((re) => re.test(text));
}

export function detectLanguage(text: string, fallback: Language = 'en'): Language {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';

  const hinglishScore = (
    text.match(
      /\b(?:haan|han|nahi|nhi|kal|parso|aaj|subah|dopahar|shaam|ghar|bhaiya|galat|chahiye|paas|mera|meri|wapas|kya|karo|bhej|bhejo|abhi|sahi|theek|thik|dost|pagal|bekaar|mat|le\s+jao|de\s+do|dunga|lunga|hota|tha|thi|hai|hain|hoon|hu|pe|ko|ke|ki|mein|main|se|kyun|baar|kaun|jeeta|kar\s+sakta|karta|chhoot|toh|phir|pehle|pata|dimaag|khao|band|jaunga|aunga|aa\s+jao|aao)\b/gi,
    ) || []
  ).length;

  if (hinglishScore >= 1) return 'hinglish';
  if (/[a-zA-Z]/.test(text)) return 'en';
  return fallback;
}
