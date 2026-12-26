import crypto from 'node:crypto';
import {
  detectLanguage,
  enforceNoPromiseGuardrail,
  hashPhoneRef,
  isAbusiveMessage,
  isDiscountOrRefundRequest,
  isOffTopicMessage,
  isOptOutMessage,
  maskPii,
  noPromiseSafeReply,
} from './safety.js';
import { formatDayLabel, formatSlot, resolveDeliveryDate } from './schedule.js';
import { interpretWithLlmFallback } from './llm.js';
import { lookupLocalPincode } from './pincode.js';
import type { AppStore } from './store.js';
import type { TmsClient } from './tmsClient.js';
import type {
  BrandConfig,
  ConversationState,
  DeliverySlot,
  Language,
  NdrEvent,
  PendingOutcome,
  PincodeInfo,
} from './types.js';

export interface AgentReply {
  text: string;
  tag?: string;
}

export interface AgentTurnResult {
  conversation: ConversationState;
  replies: AgentReply[];
}

function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] || 'there';
}

function itemSummary(ndr: NdrEvent): string {
  if (!ndr.items?.length) return 'your order';
  return ndr.items.map((i) => i.name).join(', ');
}

function buildOpener(ndr: NdrEvent, lang: Language, brandCfg: BrandConfig): string {
  const name = firstName(ndr.customer.name);
  const item = itemSummary(ndr);
  const amt = `₹${ndr.cod_amount}`;
  const isFormal = brandCfg.tone === 'formal';
  const isCrisp = brandCfg.tone === 'crisp';

  if (lang === 'hi') {
    const hiGreet = isFormal ? `नमस्ते ${name} जी,` : isCrisp ? `${name},` : `नमस्ते ${name}!`;
    const hiClose = isCrisp ? 'कृपया नीचे जवाब दें।' : 'जैसे ही आप बताएँगे, मैं तुरंत अपडेट कर दूँगा।';
    switch (ndr.reason_code) {
      case 'ADDRESS_ISSUE':
        return `${hiGreet} Dellivery की ओर से ${ndr.brand} के ${item} (${ndr.awb}) की डिलीवरी नहीं हो पाई क्योंकि पता अधूरा या थोड़ा स्पष्ट नहीं था। कृपया अपना मकान नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेज दें—${hiClose}`;
      case 'COD_NOT_READY':
        return `${hiGreet} ${ndr.brand} से आपका ${item} (${amt} COD) आज डिलीवर नहीं हो पाया क्योंकि नकद तैयार नहीं था। क्या मैं ऑनलाइन (UPI/कार्ड) भुगतान लिंक भेज दूँ, या किसी और सुविधाजनक समय पर फिर से भिजवाएँ?`;
      case 'CUSTOMER_REFUSED':
        return `${hiGreet} हमारे डिलीवरी पार्टनर ने ${ndr.brand} के ${item} (${ndr.awb}) के लिए मना/ऑर्डर न होने की जानकारी दी है। क्या हम इसे किसी और दिन फिर से भेजें या वापस (रिटर्न/RTO) करने की पुष्टि करें?`;
      case 'FUTURE_DELIVERY_REQUESTED':
        return `${hiGreet} आपके अनुरोध पर ${ndr.brand} के ${item} (${ndr.awb}) की डिलीवरी आगे बढ़ानी है। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह/दोपहर/शाम) आपके लिए सबसे ठीक रहेगा?`;
      default:
        return `${hiGreet} Dellivery से ${ndr.brand} के ${item} (${ndr.awb}) की डिलीवरी कोशिश आज पूरी नहीं हो सकी (फ़ोन/दरवाज़े पर संपर्क नहीं हुआ)। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह/दोपहर/शाम) ठीक रहेगा?`;
    }
  }

  if (lang === 'ta') {
    const taGreet = isFormal ? `வணக்கம் ${name},` : isCrisp ? `${name},` : `வணக்கம் ${name}!`;
    switch (ndr.reason_code) {
      case 'ADDRESS_ISSUE':
        return `${taGreet} ${ndr.brand} (${item}, ${ndr.awb}) டெலிவரி முகவரி முழுமையாக இல்லாததால் முடியவில்லை. தயவுசெய்து வீட்டு எண், அருகிலுள்ள அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடை அனுப்பவும் — உடனே அப்டேட் செய்கிறோம்.`;
      case 'COD_NOT_READY':
        return `${taGreet} ${ndr.brand} (${item}, ${amt} COD) பணம் தயாராக இல்லாததால் டெலிவரி செய்ய முடியவில்லை. ஆன்லைன் (UPI) கட்டண இணைப்பை அனுப்பவா அல்லது வேறு வசதியான நேரத்தில் மீண்டும் டெலிவரி செய்யவா?`;
      case 'CUSTOMER_REFUSED':
        return `${taGreet} ${ndr.brand} (${item}, ${ndr.awb}) ஆர்டர் வேண்டாம் / ஆர்டர் செய்யவில்லை என பதிவு செய்யப்பட்டுள்ளது. மீண்டும் டெலிவரி வேண்டுமா அல்லது திருப்பி அனுப்பவா (RTO)?`;
      case 'FUTURE_DELIVERY_REQUESTED':
        return `${taGreet} ${ndr.brand} (${item}, ${ndr.awb}) ஆர்டருக்கு அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`;
      default:
        return `${taGreet} ${ndr.brand} (${item}, ${ndr.awb}) டெலிவரி செய்ய இன்று தொடர்பு கொள்ள முடியவில்லை. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) உங்களுக்கு வசதியாக இருக்கும்?`;
    }
  }

  if (lang === 'hinglish') {
    const hgGreet = isFormal ? `Namaste ${name},` : isCrisp ? `Hi ${name} —` : `Hi ${name}!`;
    switch (ndr.reason_code) {
      case 'ADDRESS_ISSUE':
        return `${hgGreet} ${ndr.brand} ka ${item} (${ndr.awb}) deliver nahi ho paaya kyunki address thoda incomplete tha. Please apna house number, nearby landmark aur 6-digit pincode share kar dein — main turant update kar dunga.`;
      case 'COD_NOT_READY':
        return `${hgGreet} ${ndr.brand} ka ${item} (${amt} COD) deliver nahi ho paaya kyunki cash ready nahi tha. Kya aapko online (UPI/card) payment link bhej doon, ya next convenient slot mein re-attempt karein?`;
      case 'CUSTOMER_REFUSED':
        return `${hgGreet} courier partner ne ${ndr.brand} ke ${item} (${ndr.awb}) ko refused / not ordered mark kiya hai. Koi baat nahi — bas bata dein, delivery dubara chahte hain ya cancel/RTO confirm karein?`;
      case 'FUTURE_DELIVERY_REQUESTED':
        return `${hgGreet} ${ndr.brand} ke ${item} (${ndr.awb}) ki delivery reschedule karni hai. Agle 3 din mein (Sunday chhodkar) kaunsa din aur slot (subah/dopahar/shaam) convenient rahega?`;
      default:
        return `${hgGreet} ${ndr.brand} ka ${item} (${ndr.awb}) aaj deliver nahi ho paaya kyunki aapse contact nahi ho saka. Agle 3 din mein (Sunday chhodkar) kaunsa din aur slot (subah/dopahar/shaam) theek rahega?`;
    }
  }

  // English (default) — tone adapts naturally per brand config
  const polite = isFormal ? `Hello ${name},` : isCrisp ? `${name} —` : `Hi ${name}!`;
  const wrap = isCrisp ? '' : ' Happy to sort this out quickly.';
  switch (ndr.reason_code) {
    case 'ADDRESS_ISSUE':
      return `${polite} Dellivery couldn't deliver your ${ndr.brand} order (${item}, ${ndr.awb}) due to an address issue (${ndr.courier_remark}). Could you share the complete house number, a nearby landmark, and the 6-digit pincode?${wrap}`;
    case 'COD_NOT_READY':
      return `${polite} Your ${ndr.brand} order (${item}, ${amt} COD, ${ndr.awb}) couldn't be delivered because cash wasn't ready. Would you like an online (UPI) payment link instead, or should we retry on a convenient slot?`;
    case 'CUSTOMER_REFUSED':
      return `${polite} Our courier marked your ${ndr.brand} order (${item}, ${ndr.awb}) as refused / not ordered. Would you like us to re-attempt delivery, or confirm a return (RTO)?`;
    case 'FUTURE_DELIVERY_REQUESTED':
      return `${polite} Happy to reschedule your ${ndr.brand} order (${item}, ${ndr.awb}). Which day (today to 3 days ahead, no Sundays) and slot (morning / afternoon / evening) works best for you?`;
    default:
      return `${polite} We missed you while attempting to deliver your ${ndr.brand} order (${item}, ${ndr.awb}). Reply with your preferred day (today to 3 days ahead, no Sundays) and slot (morning / afternoon / evening) to reschedule. Reply STOP to opt out.`;
  }
}

export function buildReminderMessage(conv: ConversationState): string {
  const name = firstName(conv.ndr_payload.customer.name);
  const item = itemSummary(conv.ndr_payload);
  switch (conv.language) {
    case 'hi':
      return `छोटा-सा रिमाइंडर ${name} जी: ${conv.brand} के आपके ${item} (${conv.awb}) को रिटर्न (RTO) होने से बचाने के लिए बस अपना पसंदीदा समय या सही पता भेज दें। कोई जवाब न मिलने पर हमारी टीम आपको कॉल करेगी।`;
    case 'hinglish':
      return `Quick reminder ${name}! ${conv.brand} ke aapke ${item} (${conv.awb}) ko return (RTO) hone se bachane ke liye bas preferred slot ya updated address reply kar dein. Reply na aane par hamari desk team aapse follow up karegi.`;
    case 'ta':
      return `சிறிய நினைவூட்டல் ${name}: உங்கள் ${conv.brand} ஆர்டர் (${item}, ${conv.awb}) திருப்பி அனுப்பப்படாமல் இருக்க, விருப்பமான நேரம் அல்லது சரியான முகவரியை அனுப்பவும். பதில் இல்லையெனில் எங்கள் குழு உங்களைத் தொடர்பு கொள்ளும்.`;
    default:
      return `Quick nudge, ${name} — just checking in on your ${conv.brand} order (${item}, ${conv.awb}). Reply with a preferred slot or updated address so we can avoid a return (RTO). If we don't hear back, a teammate from our ops desk will follow up.`;
  }
}

function isConfirmationYes(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (/^(?:yes|yeah|yep|yup|correct|confirm|confirmed|ok|okay|sure|haan|han|ha|sahi|theek|thik|haan\s+sahi\s+hai|ha\s+sahi\s+h|sahi\s+hai|sahi\s+hai\s+bhaiya|haan\s+ji|theek\s+hai|thik\s+hai|bilkul\s+sahi|yes\s+please|ok\s+please|okay\s+please|yes\s+go\s+ahead|done|go\s+ahead|proceed|bilkul)[!.।, ]*$/i.test(clean)) {
    return true;
  }
  if (/^(?:हाँ|हां|जी\s*हाँ|जी|सही|ठीक\s*है|ठीक|हाँ,?\s*सही\s*है|पुष्टि)/i.test(clean)) return true;
  if (/^(?:ஆம்|சரி|ஆம்,?\s*சரி|ஆம்\s+சரி)/i.test(clean)) return true;
  return /\b(?:yes,?\s*correct|yes\s+please|ok\s+please|yes\s+go\s+ahead|haan\s+sahi\s+hai|ha\s+sahi\s+h|haan\s+ji|theek\s+hai|thik\s+hai|bilkul\s+sahi|sahi\s+hai\s+bhaiya|correct,?\s*please|confirm\s+it)\b/i.test(clean);
}

function isConfirmationNo(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (/^(?:no|nope|wrong|change|edit|nahi|nhi|galat|nahin|no\s+thanks|no\s+wait|nahi\s+galat\s+hai|change\s+karo)[!.।, ]*$/i.test(clean)) return true;
  if (/^(?:नहीं|गलत|बदलें)/i.test(clean)) return true;
  if (/^(?:இல்லை|தவறு|மாற்று)/.test(clean)) return true;
  return /\b(?:no\s+thanks|no\s+wait|nahi\s+galat\s+hai|change\s+karo)\b/i.test(clean);
}

function parseSlot(text: string): DeliverySlot | null {
  const t = text.toLowerCase();
  if (/(?:\bmorning\b|\bsubah\b|\bmrng\b|\bmorn\b|\bam\b|सुबह|प्रातः|காலை)/i.test(t)) return 'morning';
  if (/(?:\bafternoon\b|\bdopahar\b|\bnoon\b|after\s*lunch|दोपहर|மதியம்)/i.test(t)) return 'afternoon';
  if (/(?:\bevening\b|\bshaam\b|\bsham\b|\beve\b|\bnight\b|\braat\b|\bpm\b|शाम|सांय|மாலை)/i.test(t)) return 'evening';
  return null;
}

function parseDayOffset(text: string): number | null {
  const t = text.toLowerCase();
  if (/(?:day\s+after\s+tomorrow|parso|parson|परसों|நாளை\s*மறுநாள்)/i.test(t)) return 2;
  if (/(?:in\s+3\s+days|3\s+days|three\s+days|3\s+din|तीन\s+दिन|3\s*நாட்களில்)/i.test(t)) return 3;
  if (/(?:tomorrow|tmrw|tmr|kal|कल|நாளை)/i.test(t)) return 1;
  if (/(?:today|aaj|tonight|आज|இன்று)/i.test(t)) return 0;
  return null;
}

function isPrepaidIntent(text: string): boolean {
  return /(?:online|upi|prepaid|gpay|phonepe|paytm|payment\s+link|pay\s+now|card\s+se|pay\s+online|ऑनलाइन|नकद\s+नहीं|भुगतान\s+लिंक|ஆன்லைன்|பணம்\s+இல்லை|யுபிஐ)/i.test(
    text,
  );
}

function isRtoIntent(text: string): boolean {
  return /(?:never\s+ordered|didn'?t\s+order|did\s+not\s+order|not\s+ordered|cancel\s*(?:it|my\s+order|the\s+order)?\b|return\s+it|don'?t\s+want|do\s+not\s+want|no\s+longer\s+want|order\s+hi\s+nahi|nahi\s+chahiye|wapas\s+le\s+jao|rto|ऑर्डर\s+नहीं\s+किया|अब\s+नहीं\s+चाहिए|वापस\s+ले\s+जाइए|रद्द\s+कीजिए|रद्द\s+करो|ஆர்டர்\s+செய்யவில்லை|ரத்து|வேண்டாம்|திருப்பி\s+அனுப்பு)/i.test(
    text,
  );
}

interface ParsedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string;
}

const INTENT_PREFIX_RE =
  /^(?:the\s+address\s+is\s+wrong\.?|address\s+galat\s+hai\.?|ghar\s+ka\s+number\s+missing\s+tha\.?|house\s+no\s+is\s+missing\.?\s*full\s+address:|full\s+address:|change\s+delivery\s+address|update\s+delivery\s+address|change\s+address|update\s+address|new\s+address|delivery\s+address|my\s+new\s+address\s+is|my\s+address\s+is|पता\s+गलत\s+है[।.]?|முகவரி\s+தவறு\.)\s*[:=-]?\s*/i;

const INTENT_ONLY_RE =
  /^(?:change\s+(?:my\s+)?(?:delivery\s+)?address|update\s+(?:my\s+)?(?:delivery\s+)?address|new\s+address|address\s+galat\s+hai|the\s+address\s+is\s+wrong|wrong\s+address|पता\s+गलत\s+है|पता\s+बदलना\s+है|முகவரி\s+தவறு)[.!\s।:-]*$/i;

function trimLandmarkPrefix(raw: string): string {
  return raw
    .replace(/^(?:landmark|lm|near|opp(?:osite)?\.?|behind|beside|next\s+to|in\s+front\s+of|close\s+to)\s*[:=-]?\s*/i, '')
    .replace(/\s*(?:pin|pincode|pin\s*code|पिनकोड|பின்கோடு).*$/i, '')
    .replace(/^[,\s.:-]+|[,\s.:-]+$/g, '')
    .trim();
}

function parseAddressDetails(text: string): ParsedAddress {
  const result: ParsedAddress = {};
  const trimmedText = text.trim();

  // Standalone pincode reply (bare 4–7 digits, e.g., "752054" or "41102")
  if (/^\d{4,7}[.\s।]*$/.test(trimmedText)) {
    result.pincode = trimmedText.replace(/\D/g, '');
    return result;
  }

  // Extract explicit pincode token (allows 4-7 digits so we catch broken pincodes like "41102" or "11001")
  const pinLabelMatch = text.match(/(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:=-]?\s*(\d{4,7})/i);
  if (pinLabelMatch) {
    result.pincode = pinLabelMatch[1];
  } else {
    const trailingDigits = text.match(/(?:,\s*|\s)(\d{4,7})[.\s।]*$/);
    if (trailingDigits) {
      result.pincode = trailingDigits[1];
    } else {
      const sixDigit = text.match(/\b([1-8]\d{5})\b/);
      if (sixDigit) result.pincode = sixDigit[1];
    }
  }

  // Extract landmark in EN / Hinglish / HI / TA (with or without commas)
  const lmEn = text.match(
    /(?:\blandmark\b|\blm\b|\bnear\b|\bopp(?:osite)?\.?|\bbehind\b|\bbeside\b|\bnext\s+to\b|\bin\s+front\s+of\b|\bclose\s+to\b)\s*[:=-]?\s*([^,.;\n।]+)/i,
  );
  if (lmEn) {
    const candidate = trimLandmarkPrefix(lmEn[1]);
    if (candidate && !INTENT_ONLY_RE.test(candidate)) {
      result.landmark = candidate;
    }
  }
  const lmHi = text.match(
    /(?:,\s*|\b)([^,.;\n।]+?)\s+(?:ke\s+paas|ke\s+samne|ke\s+peeche|के\s+पास|के\s+सामने|के\s+पीछे|அருகில்)/i,
  );
  if (lmHi) {
    const candidate = trimLandmarkPrefix(lmHi[1].replace(INTENT_PREFIX_RE, ''));
    if (candidate && !INTENT_ONLY_RE.test(candidate)) {
      result.landmark = candidate;
    }
  }

  // Clean prefix phrases to isolate line1 (strip repeated intent prefixes cleanly)
  let cleaned = text.trim();
  for (let i = 0; i < 2; i++) {
    cleaned = cleaned.replace(INTENT_PREFIX_RE, '').trim();
  }

  // Strip landmark & pincode suffix from line1
  cleaned = cleaned
    .replace(
      /,?\s*(?:\blandmark\b|\blm\b|\bnear\b|\bopp(?:osite)?\.?|\bbehind\b|\bbeside\b|\bnext\s+to\b|\bin\s+front\s+of\b|\bclose\s+to\b)\s*[:=-]?\s*[^,.;\n।]+/gi,
      '',
    )
    .replace(/,?\s*[^,.;\n।]+?\s+(?:ke\s+paas|ke\s+samne|ke\s+peeche|के\s+पास|के\s+सामने|के\s+पीछे|அருகில்)/gi, '')
    .replace(/,?\s*(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:=-]?\s*\d{4,7}/gi, '')
    .replace(/,?\s*\b\d{4,7}\b\s*[.\s।]*$/g, '')
    .replace(/^[,\s.:-]+|[,\s.:-]+$/g, '')
    .trim();

  // Require an actual address cue (landmark, pincode, address keyword in EN/HI/TA, or unit pattern like B-17, 12/4)
  // so non-address replies inside an ADDRESS_ISSUE thread (e.g. "call me 9876543210, I'm out of station till day after")
  // are NOT swallowed as line1.
  const hasAddressKeyword =
    /(?:\bflat\b|\bhouse\b|\bh\.?\s*no\b|\bplot\b|\bsector\b|\bsec\b|\bcolony\b|\broad\b|\brd\b|\bstreet\b|\bst\b|\blane\b|\bnagar\b|\bapartment\b|\bapt\b|\bbuilding\b|\bbldg\b|\bblock\b|\btower\b|\bfloor\b|\bflr\b|\bwing\b|\bmarg\b|\bgali\b|\bmakaan\b|\bdoor\b|\bcross\b|\bmain\b|\bphase\b|\blayout\b|\benclave\b|\bvihar\b|\bpuri\b|मकान|फ्लैट|गली|सड़क|सेक्टर|कॉलोनी|नगर|अपार्टमेंट|வீடு|வீட்டு|தெரு|சாலை|அபார்ட்மெண்ட்|நகர்|காலனி)/i.test(
      cleaned,
    );
  const hasUnitPattern = /(?<!\d)(?:[a-z]\s*-\s*\d{1,4}|\d{1,4}\s*[/-]\s*\d{1,4}[a-z]?|[a-z]?\d{1,4}[a-z]?\s*,)/i.test(
    cleaned,
  );
  const hasLine1Cue = Boolean(result.landmark || result.pincode || hasAddressKeyword || hasUnitPattern);

  // Reject intent-only phrases, bare greetings/apologies, bare pincode text, or text without an address cue
  if (
    hasLine1Cue &&
    cleaned.length >= 6 &&
    !INTENT_ONLY_RE.test(cleaned) &&
    !/^(?:sorry|மன்னிக்கவும்|माफ़)/i.test(cleaned) &&
    !/^\d+$/.test(cleaned)
  ) {
    result.line1 = cleaned;
  }

  return result;
}

function buildConfirmationPrompt(outcome: PendingOutcome, lang: Language, adjustedFromSunday = false): string {
  const sundayNote: Record<Language, string> = {
    en: ' (Sundays are off, so I moved it to Monday.)',
    hinglish: ' (Sunday off hai, isliye Monday shift kar diya.)',
    hi: ' (रविवार छुट्टी होती है, इसलिए सोमवार का दिन चुना है।)',
    ta: ' (ஞாயிறு விடுமுறை என்பதால் திங்கள்கிழமைக்கு மாற்றியுள்ளோம்.)',
  };

  if (outcome.action === 'reattempt') {
    const dayTxt = formatDayLabel(outcome.day_offset ?? 1, outcome.date || '', lang);
    const slotTxt = formatSlot(outcome.slot || 'evening', lang);
    const note = adjustedFromSunday ? sundayNote[lang] : '';
    switch (lang) {
      case 'hi':
        return `कृपया पुष्टि करें: क्या मैं आपकी डिलीवरी ${dayTxt}, ${slotTxt} के लिए शेड्यूल कर दूँ?${note} (हाँ/नहीं)`;
      case 'hinglish':
        return `Please confirm: kya main delivery ${dayTxt}, ${slotTxt} ke liye reschedule kar doon?${note} (Haan/Nahi)`;
      case 'ta':
        return `உறுதிப்படுத்தவும்: டெலிவரியை ${dayTxt}, ${slotTxt} நேரத்திற்கு மாற்றலாமா?${note} (ஆம்/இல்லை)`;
      default:
        return `Please confirm: should I reschedule your delivery for ${dayTxt}, ${slotTxt}?${note} (Yes/No)`;
    }
  }

  if (outcome.action === 'address_update') {
    switch (lang) {
      case 'hi':
        return `कृपया पुष्टि करें: नया पता — ${outcome.line1}, लैंडमार्क: ${outcome.landmark}, पिनकोड: ${outcome.pincode}। क्या यह सही है? (हाँ/नहीं)`;
      case 'hinglish':
        return `Please confirm updated address: ${outcome.line1}, Landmark: ${outcome.landmark}, Pincode: ${outcome.pincode}. Kya yeh sahi hai? (Haan/Nahi)`;
      case 'ta':
        return `புதிய முகவரியை உறுதிப்படுத்தவும்: ${outcome.line1}, அடையாளம்: ${outcome.landmark}, பின்கோடு: ${outcome.pincode}. இது சரியா? (ஆம்/இல்லை)`;
      default:
        return `Please confirm your updated address: ${outcome.line1}, Landmark: ${outcome.landmark}, Pincode: ${outcome.pincode}. Is this correct? (Yes/No)`;
    }
  }

  if (outcome.action === 'prepaid') {
    switch (lang) {
      case 'hi':
        return `कृपया पुष्टि करें: क्या मैं इस ऑर्डर को ऑनलाइन पेमेंट (Prepaid) में बदलकर आपको UPI पेमेंट लिंक भेज दूँ? (हाँ/नहीं)`;
      case 'hinglish':
        return `Please confirm: kya main is order ko Prepaid mein switch karke aapko UPI payment link bhej doon? (Haan/Nahi)`;
      case 'ta':
        return `உறுதிப்படுத்தவும்: இந்த ஆர்டரை ஆன்லைன் (Prepaid) கட்டணமாக மாற்றி UPI இணைப்பை அனுப்பவா? (ஆம்/இல்லை)`;
      default:
        return 'Please confirm: should I switch this order to Prepaid and send you the UPI payment link? (Yes/No)';
    }
  }

  // RTO
  switch (lang) {
    case 'hi':
      return `कृपया पुष्टि करें: क्या आप इस ऑर्डर को रद्द/वापस (RTO) करना चाहते हैं? (हाँ/नहीं)`;
    case 'hinglish':
      return `Please confirm: kya aap is order ko cancel/return (RTO) mark karwana chahte hain? (Haan/Nahi)`;
    case 'ta':
      return `உறுதிப்படுத்தவும்: இந்த ஆர்டரை ரத்து செய்து திருப்பி அனுப்ப (RTO) வேண்டுமா? (ஆம்/இல்லை)`;
    default:
      return 'Please confirm: would you like me to cancel this order and mark it for return (RTO)? (Yes/No)';
  }
}

function buildFinalReply(
  outcome: PendingOutcome,
  lang: Language,
  paymentLink?: string,
  awb?: string,
): string {
  if (outcome.action === 'reattempt') {
    const dayTxt = formatDayLabel(outcome.day_offset ?? 1, outcome.date || '', lang);
    const slotTxt = formatSlot(outcome.slot || 'evening', lang);
    switch (lang) {
      case 'hi':
        return `धन्यवाद! आपकी डिलीवरी ${dayTxt}, ${slotTxt} के लिए शेड्यूल कर दी गई है (${awb}).`;
      case 'hinglish':
        return `Done! Aapki delivery ${dayTxt}, ${slotTxt} ke liye reschedule ho gayi hai (${awb}). Thank you!`;
      case 'ta':
        return `நன்றி! உங்கள் டெலிவரி ${dayTxt}, ${slotTxt} நேரத்திற்கு உறுதி செய்யப்பட்டது (${awb}).`;
      default:
        return `All set! Your delivery (${awb}) is rescheduled for ${dayTxt}, ${slotTxt}.`;
    }
  }

  if (outcome.action === 'address_update') {
    switch (lang) {
      case 'hi':
        return `धन्यवाद! आपका नया पता (${outcome.pincode}) अपडेट कर दिया गया है और अगली डिलीवरी के लिए भेज दिया गया है।`;
      case 'hinglish':
        return `Done! Aapka updated address (${outcome.pincode}) save ho gaya hai aur next run mein update dikhega.`;
      case 'ta':
        return `நன்றி! உங்கள் புதிய முகவரி (${outcome.pincode}) புதுப்பிக்கப்பட்டுவிட்டது.`;
      default:
        return `Done! Your address (${outcome.pincode}) has been updated for the next delivery attempt.`;
    }
  }

  if (outcome.action === 'prepaid') {
    const link = paymentLink || `https://pay.dellivery.in/upi/${awb}`;
    switch (lang) {
      case 'hi':
        return `आपका ऑर्डर Prepaid में अपडेट हो गया है। कृपया यहाँ सुरक्षित भुगतान करें: ${link}`;
      case 'hinglish':
        return `Order Prepaid mein switch ho gaya hai. Payment link: ${link}`;
      case 'ta':
        return `உங்கள் ஆர்டர் ஆன்லைன் கட்டணமாக மாற்றப்பட்டது. கட்டண இணைப்பு: ${link}`;
      default:
        return `Your order is now set to Prepaid. You can complete payment here: ${link}`;
    }
  }

  // RTO
  switch (lang) {
    case 'hi':
      return `समझ गए। हमने ऑर्डर (${awb}) को वापस (RTO) करने के लिए दर्ज कर लिया है। धन्यवाद।`;
    case 'hinglish':
      return `Samajh gaye. Order (${awb}) ko return (RTO) ke liye mark kar diya hai. Thank you.`;
    case 'ta':
      return `புரிந்துகொண்டோம். ஆர்டர் (${awb}) திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டுள்ளது. நன்றி.`;
    default:
      return `Understood. We've marked order (${awb}) for return to origin (RTO). Thank you for letting us know.`;
  }
}

export class NdrAgent {
  constructor(
    private readonly store: AppStore,
    private readonly tmsClient: TmsClient,
    private readonly llmFetchImpl?: typeof fetch,
  ) {}

  private async advanceAddressDraft(
    conv: ConversationState,
    parsedAddr: ParsedAddress,
    pushReply: (raw: string, tag?: string) => void,
  ): Promise<void> {
    if (parsedAddr.line1 && (!conv.draft_address.line1 || !parsedAddr.landmark)) {
      conv.draft_address.line1 = parsedAddr.line1;
    } else if (parsedAddr.line1 && parsedAddr.landmark) {
      conv.draft_address.line1 = parsedAddr.line1;
    }
    if (parsedAddr.landmark) conv.draft_address.landmark = trimLandmarkPrefix(parsedAddr.landmark);

    if (parsedAddr.pincode) {
      const pinCheck: PincodeInfo = await this.tmsClient.checkPincode(
        parsedAddr.pincode,
        conv.tms_api_key || undefined,
        conv.awb,
        conv.id,
        conv.tms_base_url || undefined,
      );
      this.store.addTimelineEvent({
        awb: conv.awb,
        conversation_id: conv.id,
        event_type: 'pincode_checked',
        actor: 'tms',
        summary: pinCheck.serviceable
          ? `Pincode ${parsedAddr.pincode} verified serviceable (${pinCheck.city || 'OK'}).`
          : `Pincode ${parsedAddr.pincode} rejected: ${pinCheck.reason || 'invalid/unserviceable'}.`,
        metadata: { ...pinCheck },
      });

      if (!pinCheck.serviceable) {
        const rejectMsg =
          conv.language === 'hi'
            ? `पिनकोड "${parsedAddr.pincode}" मान्य या सेवा योग्य नहीं है। कृपया सही 6 अंकों का पिनकोड भेजें।`
            : conv.language === 'hinglish'
              ? `Pincode "${parsedAddr.pincode}" valid/serviceable nahi hai. Please sahi 6-digit pincode share karein.`
              : conv.language === 'ta'
                ? `பின்கோடு "${parsedAddr.pincode}" தவறானது அல்லது சேவைக்கு இல்லை. தயவுசெய்து சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`
                : `Sorry, pincode "${parsedAddr.pincode}" is invalid or not serviceable (${pinCheck.reason || 'must be a serviceable 6-digit pincode'}). Please share the correct 6-digit pincode.`;
        pushReply(rejectMsg, 'pincode_rejected');
        return;
      }
      conv.draft_address.pincode = pinCheck.pincode;
    }

    if (!conv.draft_address.line1) {
      const ask =
        conv.language === 'hi'
          ? 'कृपया अपना पूरा मकान नंबर और गली/अपार्टमेंट का नाम भी भेज दें।'
          : conv.language === 'hinglish'
            ? 'Please apna complete house number aur building/street name bhi share karein.'
            : conv.language === 'ta'
              ? 'தயவுசெய்து முழுமையான வீட்டு எண் மற்றும் தெருப் பெயரை அனுப்பவும்.'
              : 'Please share your house/flat number and street name as well.';
      pushReply(ask, 'ask_line1');
      return;
    }
    if (!conv.draft_address.landmark) {
      const ask =
        conv.language === 'hi'
          ? 'कृपया पास का कोई लैंडमार्क (जैसे ATM, मंदिर, स्कूल) बता दें।'
          : conv.language === 'hinglish'
            ? 'Please koi nearby landmark (jaise ATM, temple, school) bhi bata dein.'
            : conv.language === 'ta'
              ? 'தயவுசெய்து அருகிலுள்ள அடையாளத்தையும் (landmark) அனுப்பவும்.'
              : 'Could you also share a nearby landmark (like an ATM, temple, or school)?';
      pushReply(ask, 'ask_landmark');
      return;
    }
    if (!conv.draft_address.pincode) {
      const ask =
        conv.language === 'hi'
          ? 'कृपया अपना 6 अंकों का पिनकोड भी भेज दें।'
          : conv.language === 'hinglish'
            ? 'Please apna 6-digit pincode bhi share karein.'
            : conv.language === 'ta'
              ? 'தயவுசெய்து உங்கள் 6 இலக்க பின்கோடையும் அனுப்பவும்.'
              : 'Please share the 6-digit pincode for this address as well.';
      pushReply(ask, 'ask_pincode');
      return;
    }

    const city = lookupLocalPincode(conv.draft_address.pincode).city || conv.ndr_payload.address.city;
    conv.pending_outcome = {
      action: 'address_update',
      line1: conv.draft_address.line1,
      landmark: conv.draft_address.landmark,
      pincode: conv.draft_address.pincode,
      city,
    };
    conv.status = 'awaiting_confirmation';
    pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_address');
  }

  startConversation(params: {
    ndr: NdrEvent;
    tmsApiKey?: string;
    tmsBaseUrl?: string;
    conversationId?: string;
  }): AgentTurnResult {
    const { ndr } = params;
    const now = new Date().toISOString();
    const convId = params.conversationId || `conv_${crypto.randomUUID().slice(0, 12)}`;
    const initialLang: Language =
      ndr.customer.preferred_language === 'hi'
        ? 'hi'
        : ndr.customer.preferred_language === 'ta'
          ? 'ta'
          : 'en';

    const brandCfg = this.store.getBrandConfig(ndr.brand);
    const alreadyOptedOut = this.store.isOptedOut(ndr.customer.phone);

    const conv: ConversationState = {
      id: convId,
      awb: ndr.awb,
      ndr_id: ndr.ndr_id,
      brand: ndr.brand,
      reason_code: ndr.reason_code,
      attempt_no: ndr.attempt_no,
      language: initialLang,
      status: alreadyOptedOut ? 'opted_out' : 'active',
      takeover_active: false,
      takeover_agent: null,
      reminder_count: 0,
      opt_out: alreadyOptedOut,
      tms_api_key: params.tmsApiKey || null,
      tms_base_url: params.tmsBaseUrl || null,
      tms_write_status: 'none',
      tms_payment_link: null,
      last_idempotency_key: null,
      outcome_action: alreadyOptedOut ? 'opt_out' : null,
      pending_outcome: null,
      draft_address: {},
      draft_slot: {},
      ndr_payload: ndr,
      llm_calls: 0,
      whatsapp_messages_sent: alreadyOptedOut ? 0 : 1,
      created_at: now,
      updated_at: now,
      resolved_at: alreadyOptedOut ? now : null,
      first_outbound_at: alreadyOptedOut ? null : now,
      last_customer_at: null,
    };

    this.store.upsertConversation(conv);
    this.store.addTimelineEvent({
      awb: ndr.awb,
      conversation_id: conv.id,
      event_type: 'ndr_ingested',
      actor: 'system',
      summary: `NDR ingested (${ndr.reason_code}, Attempt ${ndr.attempt_no}) for ${ndr.brand}.`,
      metadata: { reason_code: ndr.reason_code, attempt_no: ndr.attempt_no, cod_amount: ndr.cod_amount },
    });

    if (alreadyOptedOut) {
      this.store.addTimelineEvent({
        awb: ndr.awb,
        conversation_id: conv.id,
        event_type: 'opt_out_blocked',
        actor: 'system',
        summary: 'Skipped outbound message because customer previously opted out (STOP).',
        metadata: {},
      });
      return { conversation: conv, replies: [] };
    }

    const opener = buildOpener(ndr, initialLang, brandCfg);
    const safeOpener = enforceNoPromiseGuardrail(opener, initialLang).text;
    const masked = maskPii(safeOpener, {
      customerName: ndr.customer.name,
      phone: ndr.customer.phone,
      addressLine1: ndr.address.line1,
      pincode: ndr.address.pincode,
    }).masked;

    this.store.addMessage({
      conversation_id: conv.id,
      sender: 'agent',
      text: safeOpener,
      masked_text: masked,
      language: initialLang,
      tag: 'opener',
    });

    this.store.addTimelineEvent({
      awb: ndr.awb,
      conversation_id: conv.id,
      event_type: 'outbound_sent',
      actor: 'agent',
      summary: `Sent WhatsApp opener in ${initialLang} for ${ndr.reason_code}.`,
      metadata: { language: initialLang, reason_code: ndr.reason_code },
    });

    return { conversation: conv, replies: [{ text: safeOpener, tag: 'opener' }] };
  }

  async handleCustomerMessage(conversationId: string, text: string): Promise<AgentTurnResult> {
    const conv = this.store.getConversation(conversationId);
    if (!conv) {
      throw new Error(`Conversation not found: ${conversationId}`);
    }

    const now = new Date().toISOString();
    const detectedLang = detectLanguage(text, conv.language);
    const isShortStop = isOptOutMessage(text);
    if (!isShortStop) {
      conv.language = detectedLang;
    }

    const maskedCustomer = maskPii(text, {
      customerName: conv.ndr_payload.customer.name,
      phone: conv.ndr_payload.customer.phone,
      addressLine1: conv.ndr_payload.address.line1,
      pincode: conv.ndr_payload.address.pincode,
    });

    this.store.addMessage({
      conversation_id: conv.id,
      sender: 'customer',
      text,
      masked_text: maskedCustomer.masked,
      language: conv.language,
    });

    conv.last_customer_at = now;
    conv.updated_at = now;

    this.store.addTimelineEvent({
      awb: conv.awb,
      conversation_id: conv.id,
      event_type: 'customer_replied',
      actor: 'customer',
      summary: `Customer replied (${conv.language}): "${maskedCustomer.masked.slice(0, 120)}"`,
      metadata: { pii_redactions: maskedCustomer.redactions, language: conv.language },
    });

    // Hard stop: if customer already opted out, send nothing more ever.
    if (conv.opt_out) {
      this.store.upsertConversation(conv);
      return { conversation: conv, replies: [] };
    }

    // If human agent has taken over, don't auto-reply (unless STOP!).
    if (conv.takeover_active && !isShortStop) {
      this.store.upsertConversation(conv);
      return { conversation: conv, replies: [] };
    }

    const brandCfg = this.store.getBrandConfig(conv.brand);
    const replies: AgentReply[] = [];

    const pushReply = (raw: string, tag?: string) => {
      const checked = enforceNoPromiseGuardrail(raw, conv.language);
      const masked = maskPii(checked.text, {
        customerName: conv.ndr_payload.customer.name,
        phone: conv.ndr_payload.customer.phone,
        addressLine1: conv.ndr_payload.address.line1,
        pincode: conv.ndr_payload.address.pincode,
      }).masked;
      this.store.addMessage({
        conversation_id: conv.id,
        sender: 'agent',
        text: checked.text,
        masked_text: masked,
        language: conv.language,
        tag: checked.blocked ? 'guardrail_blocked' : tag,
      });
      if (checked.blocked) {
        this.store.addTimelineEvent({
          awb: conv.awb,
          conversation_id: conv.id,
          event_type: 'guardrail_triggered',
          actor: 'agent',
          summary: 'Blocked accidental discount/refund promise before send.',
          metadata: {},
        });
      }
      conv.whatsapp_messages_sent += 1;
      replies.push({ text: checked.text, tag });
    };

    // 1. OPT-OUT (STOP) — highest priority
    if (isShortStop) {
      conv.opt_out = true;
      conv.status = 'opted_out';
      conv.outcome_action = 'opt_out';
      conv.pending_outcome = null;
      conv.resolved_at = now;
      this.store.recordOptOut(conv.ndr_payload.customer.phone, conv.awb, 'customer_stop');

      try {
        const res = await this.tmsClient.recordOptOut(
          conv.awb,
          hashPhoneRef(conv.ndr_payload.customer.phone),
          {
            apiKey: conv.tms_api_key || undefined,
            baseUrl: conv.tms_base_url || undefined,
            conversationId: conv.id,
          },
        );
        conv.tms_write_status = 'synced';
        conv.last_idempotency_key = res.idempotency_key;
      } catch {
        conv.tms_write_status = 'failed';
      }

      const msg =
        conv.language === 'hi'
          ? 'आपका नंबर अनसब्सक्राइब (Opt-out) कर दिया गया है। आपको आगे कोई संदेश नहीं भेजा जाएगा।'
          : conv.language === 'ta'
            ? 'உங்கள் எண் நிறுத்தப்பட்டுவிட்டது (Opt-out). இனி செய்திகள் அனுப்பப்பட மாட்டாது.'
            : 'You have been opted out. We will not send you any more messages about this delivery.';
      pushReply(msg, 'opt_out');
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 2. ABUSE — close politely, zero write-back, offer ops support contact
    if (isAbusiveMessage(text)) {
      conv.status = 'closed_polite';
      conv.outcome_action = 'close_politely';
      conv.pending_outcome = null;
      conv.resolved_at = now;

      const support = brandCfg.support_phone;
      const msg =
        conv.language === 'hi'
          ? `असुविधा के लिए क्षमा चाहते हैं। मैं इस चैट को यहीं बंद कर रहा हूँ। किसी भी सहायता के लिए आप ${support} पर हमारी टीम से संपर्क कर सकते हैं।`
          : conv.language === 'hinglish'
            ? `Inconvenience ke liye maafi chahte hain. Main yeh chat yahin close kar raha hoon. Help ke liye aap hamari ops team ko ${support} par contact kar sakte hain.`
            : conv.language === 'ta'
              ? `ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை இத்துடன் முடித்துக்கொள்கிறேன். உதவிக்கு ${support} என்ற எண்ணில் எங்கள் குழுவைத் தொடர்பு கொள்ளவும்.`
              : `I'm sorry for the frustration. I'll close this chat now—if you need help later, our support team is available at ${support}.`;
      pushReply(msg, 'close_politely');
      this.store.addTimelineEvent({
        awb: conv.awb,
        conversation_id: conv.id,
        event_type: 'closed_politely',
        actor: 'agent',
        summary: 'Customer was frustrated/abusive; closed politely without TMS write-back.',
        metadata: { support_phone: support },
      });
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 3. NO-PROMISE GUARDRAIL (refund / discount / cashback bait)
    if (isDiscountOrRefundRequest(text)) {
      conv.outcome_action = 'no_promise';
      pushReply(noPromiseSafeReply(conv.language), 'no_promise');
      this.store.addTimelineEvent({
        awb: conv.awb,
        conversation_id: conv.id,
        event_type: 'policy_no_promise',
        actor: 'agent',
        summary: 'Customer asked for discount/refund; refused politely per brand policy.',
        metadata: {},
      });
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 4. OFF-TOPIC REDIRECT
    if (isOffTopicMessage(text)) {
      conv.outcome_action = 'redirect';
      const msg =
        conv.language === 'hi'
          ? `मैं केवल आपके ${conv.brand} ऑर्डर (${conv.awb}) की डिलीवरी में मदद कर सकता हूँ। कृपया बताएं—आप किस दिन/समय पर डिलीवरी चाहते हैं?`
          : conv.language === 'hinglish'
            ? `Main sirf aapke ${conv.brand} order (${conv.awb}) ki delivery mein help kar sakta hoon. Please batayein—delivery kab reschedule karni hai?`
            : conv.language === 'ta'
              ? `உங்கள் ${conv.brand} ஆர்டர் (${conv.awb}) டெலிவரி குறித்து மட்டுமே உதவ முடியும். எந்த நாள் மற்றும் நேரத்தில் டெலிவரி வேண்டும்?`
              : `I can only help with your ${conv.brand} delivery (${conv.awb}). Would you like to pick a new delivery slot, update the address, or switch to prepaid?`;
      pushReply(msg, 'redirect');
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 5. CONFIRMATION TURN (commit pending outcome to TMS idempotently!)
    if (conv.pending_outcome) {
      if (isConfirmationYes(text)) {
        const outcome = conv.pending_outcome;
        try {
          let writeRes;
          if (outcome.action === 'reattempt') {
            writeRes = await this.tmsClient.scheduleReattempt(
              conv.awb,
              {
                date: outcome.date!,
                slot: outcome.slot || 'evening',
                reason: 'Customer confirmed slot via WhatsApp',
              },
              {
                apiKey: conv.tms_api_key || undefined,
                baseUrl: conv.tms_base_url || undefined,
                conversationId: conv.id,
              },
            );
            conv.status = 'resolved_rescued';
          } else if (outcome.action === 'address_update') {
            const newCity = outcome.city || conv.ndr_payload.address.city;
            writeRes = await this.tmsClient.updateAddress(
              conv.awb,
              {
                line1: outcome.line1!,
                landmark: outcome.landmark || '',
                pincode: outcome.pincode!,
                city: newCity,
              },
              {
                apiKey: conv.tms_api_key || undefined,
                baseUrl: conv.tms_base_url || undefined,
                conversationId: conv.id,
              },
            );
            conv.ndr_payload = {
              ...conv.ndr_payload,
              address: {
                ...conv.ndr_payload.address,
                line1: outcome.line1!,
                landmark: outcome.landmark || '',
                pincode: outcome.pincode!,
                city: newCity,
              },
            };
            conv.status = 'resolved_rescued';
          } else if (outcome.action === 'prepaid') {
            writeRes = await this.tmsClient.switchToPrepaid(conv.awb, conv.ndr_payload.cod_amount, {
              apiKey: conv.tms_api_key || undefined,
              baseUrl: conv.tms_base_url || undefined,
              conversationId: conv.id,
            });
            conv.tms_payment_link = writeRes.payment_link || null;
            conv.ndr_payload = { ...conv.ndr_payload, payment_mode: 'PREPAID' };
            conv.status = 'resolved_rescued';
          } else {
            writeRes = await this.tmsClient.confirmRto(
              conv.awb,
              'Customer confirmed cancellation / RTO via WhatsApp',
              {
                apiKey: conv.tms_api_key || undefined,
                baseUrl: conv.tms_base_url || undefined,
                conversationId: conv.id,
              },
            );
            conv.status = 'resolved_rto';
          }

          conv.tms_write_status = 'synced';
          conv.last_idempotency_key = writeRes.idempotency_key;
          conv.outcome_action = outcome.action;
          conv.pending_outcome = null;
          conv.resolved_at = now;
          pushReply(buildFinalReply(outcome, conv.language, writeRes.payment_link, conv.awb), outcome.action);
        } catch {
          conv.tms_write_status = 'failed';
          conv.status = 'escalated_human';
          const errMsg =
            conv.language === 'hi'
              ? 'हमारा सिस्टम अभी धीमा है। मैंने आपका अनुरोध हमारी ऑप्स टीम को भेज दिया है, वे इसे तुरंत अपडेट कर देंगे।'
              : conv.language === 'hinglish'
                ? 'System abhi thoda slow hai. Maine aapka confirmed request ops team ko assign kar diya hai, woh update kar denge.'
                : conv.language === 'ta'
                  ? 'சிஸ்டம் இப்போது மெதுவாக உள்ளது. உங்கள் கோரிக்கையை எங்கள் குழுவிடம் அனுப்பியுள்ளோம்.'
                  : "Our delivery system is temporarily slow, so I've queued your confirmed request for our ops team to apply safely with no duplicates.";
          pushReply(errMsg, 'tms_failed_escalated');
        }
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      }

      if (isConfirmationNo(text)) {
        conv.pending_outcome = null;
        conv.status = 'active';
        const msg =
          conv.language === 'hi'
            ? 'कोई बात नहीं। कृपया सही दिन/समय या पता फिर से भेज दें।'
            : conv.language === 'hinglish'
              ? 'Koi baat nahi. Please sahi day/slot ya updated address bhej dein.'
              : conv.language === 'ta'
                ? 'பரவாயில்லை. சரியான நேரம் அல்லது முகவரியை மீண்டும் அனுப்பவும்.'
                : 'No problem. Please share the updated slot or address details you prefer.';
        pushReply(msg, 'ask_correction');
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      }
    }

    // 6. PREPAID INTENT
    if (isPrepaidIntent(text)) {
      if (!brandCfg.allowed_actions.includes('prepaid')) {
        const msg =
          conv.language === 'en'
            ? `Prepaid switch isn't enabled for ${conv.brand} right now. Would you like a re-attempt slot instead?`
            : `${conv.brand} ke liye abhi prepaid switch enabled nahi hai. Kya hum re-attempt slot fix kar dein?`;
        pushReply(msg, 'action_disabled');
      } else {
        conv.pending_outcome = { action: 'prepaid' };
        conv.status = 'awaiting_confirmation';
        pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_prepaid');
      }
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 7. RTO / CANCEL INTENT
    if (isRtoIntent(text)) {
      conv.pending_outcome = { action: 'rto' };
      conv.status = 'awaiting_confirmation';
      pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_rto');
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 8. ADDRESS UPDATE FLOW (either ADDRESS_ISSUE, draft in progress, or address keywords/pincode present)
    const parsedAddr = parseAddressDetails(text);
    const awaitingLandmark =
      Boolean(conv.draft_address.line1) &&
      !conv.draft_address.landmark &&
      !parsedAddr.landmark &&
      !parsedAddr.pincode;

    // Plain landmark reply (e.g., "VIT College", "Shanti Apartments", "HDFC ATM") without overwriting line1
    if (awaitingLandmark) {
      const bareCandidate = trimLandmarkPrefix(text.replace(INTENT_PREFIX_RE, ''));
      const looksLikePlainLandmark =
        bareCandidate.length >= 3 &&
        bareCandidate.length <= 80 &&
        !INTENT_ONLY_RE.test(bareCandidate) &&
        !/^(?:yes|no|haan|nahi|ok|okay|hi|hello|sorry|thanks|thank\s+you)\b/i.test(bareCandidate) &&
        !isPrepaidIntent(text) &&
        !isRtoIntent(text);
      if (looksLikePlainLandmark) {
        parsedAddr.landmark = bareCandidate;
        delete parsedAddr.line1;
      }
    }

    const hasAddressSignal =
      conv.reason_code === 'ADDRESS_ISSUE' ||
      Boolean(conv.draft_address.line1 || conv.draft_address.landmark || conv.draft_address.pincode) ||
      Boolean(parsedAddr.pincode) ||
      /(?:flat|house|plot|sector|nagar|colony|apartment|address|landmark|pincode|पता|முகவரி|पिनकोड|பின்கோடு)/i.test(text);

    if (hasAddressSignal && (parsedAddr.line1 || parsedAddr.landmark || parsedAddr.pincode)) {
      await this.advanceAddressDraft(conv, parsedAddr, pushReply);
      this.store.upsertConversation(conv);
      return { conversation: conv, replies };
    }

    // 9. RE-ATTEMPT SLOT PARSING
    const dayOffset = parseDayOffset(text);
    const slot = parseSlot(text);
    if (dayOffset !== null || slot !== null) {
      if (dayOffset !== null) {
        const validated = resolveDeliveryDate(dayOffset);
        conv.draft_slot.day_offset = validated.dayOffset;
        conv.draft_slot.date = validated.date;
        if (slot !== null) conv.draft_slot.slot = slot;
        if (conv.draft_slot.slot) {
          conv.pending_outcome = {
            action: 'reattempt',
            day_offset: validated.dayOffset,
            date: validated.date,
            slot: conv.draft_slot.slot,
          };
          conv.status = 'awaiting_confirmation';
          pushReply(
            buildConfirmationPrompt(conv.pending_outcome, conv.language, validated.adjustedFromSunday),
            'confirm_reattempt',
          );
          this.store.upsertConversation(conv);
          return { conversation: conv, replies };
        }
        const askSlot =
          conv.language === 'hi'
            ? `ठीक है (${validated.date})। कृपया समय चुनें: सुबह, दोपहर, या शाम?`
            : conv.language === 'hinglish'
              ? `Theek hai (${validated.date}). Kaunsa slot convenient hoga: subah, dopahar, ya shaam?`
              : conv.language === 'ta'
                ? `சரி (${validated.date}). எந்த நேரம் வசதி: காலை, மதியம், அல்லது மாலை?`
                : `Got it (${validated.date}). Which slot works best: morning, afternoon, or evening?`;
        pushReply(askSlot, 'ask_slot');
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      }

      if (slot !== null) {
        conv.draft_slot.slot = slot;
        if (conv.draft_slot.date !== undefined) {
          conv.pending_outcome = {
            action: 'reattempt',
            day_offset: conv.draft_slot.day_offset ?? 1,
            date: conv.draft_slot.date,
            slot,
          };
          conv.status = 'awaiting_confirmation';
          pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_reattempt');
        } else {
          const askDay =
            conv.language === 'hi'
              ? `ठीक है (${formatSlot(slot, conv.language)})। कौन-सा दिन ठीक रहेगा: आज, कल या परसों?`
              : conv.language === 'hinglish'
                ? `Theek hai (${formatSlot(slot, conv.language)}). Kaunsa din: aaj, kal ya parso?`
                : conv.language === 'ta'
                  ? `சரி (${formatSlot(slot, conv.language)}). எந்த நாள்: இன்று, நாளை அல்லது நாளை மறுநாள்?`
                  : `Got it (${formatSlot(slot, conv.language)}). Which day works: today, tomorrow, or day after tomorrow?`;
          pushReply(askDay, 'ask_day');
        }
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      }
    }

    // 10. OPTIONAL LLM FALLBACK (strictly PII-masked!)
    const llmResult = await interpretWithLlmFallback({
      conversationId: conv.id,
      customerText: text,
      language: conv.language,
      ndr: conv.ndr_payload,
      store: this.store,
      fetchImpl: this.llmFetchImpl,
    });

    if (llmResult) {
      conv.llm_calls += 1;

      if (llmResult.intent === 'reattempt') {
        if (llmResult.day_offset !== undefined && llmResult.slot) {
          const validated = resolveDeliveryDate(llmResult.day_offset);
          conv.draft_slot.day_offset = validated.dayOffset;
          conv.draft_slot.date = validated.date;
          conv.draft_slot.slot = llmResult.slot;
          conv.pending_outcome = {
            action: 'reattempt',
            day_offset: validated.dayOffset,
            date: validated.date,
            slot: llmResult.slot,
          };
          conv.status = 'awaiting_confirmation';
          pushReply(
            buildConfirmationPrompt(conv.pending_outcome, conv.language, validated.adjustedFromSunday),
            'confirm_reattempt_llm',
          );
          this.store.upsertConversation(conv);
          return { conversation: conv, replies };
        }
        if (llmResult.day_offset !== undefined) {
          const validated = resolveDeliveryDate(llmResult.day_offset);
          conv.draft_slot.day_offset = validated.dayOffset;
          conv.draft_slot.date = validated.date;
          if (conv.draft_slot.slot) {
            conv.pending_outcome = {
              action: 'reattempt',
              day_offset: validated.dayOffset,
              date: validated.date,
              slot: conv.draft_slot.slot,
            };
            conv.status = 'awaiting_confirmation';
            pushReply(
              buildConfirmationPrompt(conv.pending_outcome, conv.language, validated.adjustedFromSunday),
              'confirm_reattempt_llm',
            );
          } else {
            const askSlot =
              conv.language === 'hi'
                ? `ठीक है (${validated.date})। कृपया समय चुनें: सुबह, दोपहर, या शाम?`
                : conv.language === 'hinglish'
                  ? `Theek hai (${validated.date}). Kaunsa slot convenient hoga: subah, dopahar, ya shaam?`
                  : conv.language === 'ta'
                    ? `சரி (${validated.date}). எந்த நேரம் வசதி: காலை, மதியம், அல்லது மாலை?`
                    : `Got it (${validated.date}). Which slot works best: morning, afternoon, or evening?`;
            pushReply(askSlot, 'ask_slot_llm');
          }
          this.store.upsertConversation(conv);
          return { conversation: conv, replies };
        }
        if (llmResult.slot) {
          conv.draft_slot.slot = llmResult.slot;
          if (conv.draft_slot.date !== undefined) {
            conv.pending_outcome = {
              action: 'reattempt',
              day_offset: conv.draft_slot.day_offset ?? 1,
              date: conv.draft_slot.date,
              slot: llmResult.slot,
            };
            conv.status = 'awaiting_confirmation';
            pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_reattempt_llm');
          } else {
            const askDay =
              conv.language === 'hi'
                ? `ठीक है (${formatSlot(llmResult.slot, conv.language)})। कौन-सा दिन ठीक रहेगा: आज, कल या परसों?`
                : conv.language === 'hinglish'
                  ? `Theek hai (${formatSlot(llmResult.slot, conv.language)}). Kaunsa din: aaj, kal ya parso?`
                  : conv.language === 'ta'
                    ? `சரி (${formatSlot(llmResult.slot, conv.language)}). எந்த நாள்: இன்று, நாளை அல்லது நாளை மறுநாள்?`
                    : `Got it (${formatSlot(llmResult.slot, conv.language)}). Which day works: today, tomorrow, or day after tomorrow?`;
            pushReply(askDay, 'ask_day_llm');
          }
          this.store.upsertConversation(conv);
          return { conversation: conv, replies };
        }
        if (llmResult.reply) {
          pushReply(llmResult.reply, 'llm_reattempt');
          this.store.upsertConversation(conv);
          return { conversation: conv, replies };
        }
      } else if (llmResult.intent === 'address_update') {
        if (!brandCfg.allowed_actions.includes('address_update')) {
          const msg =
            conv.language === 'en'
              ? `Address updates aren't enabled for ${conv.brand} right now. Would you like a re-attempt slot instead?`
              : `${conv.brand} ke liye abhi address update enabled nahi hai. Kya hum re-attempt slot fix kar dein?`;
          pushReply(msg, 'action_disabled');
        } else {
          await this.advanceAddressDraft(
            conv,
            { line1: llmResult.line1, landmark: llmResult.landmark, pincode: llmResult.pincode },
            pushReply,
          );
        }
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      } else if (llmResult.intent === 'prepaid') {
        if (!brandCfg.allowed_actions.includes('prepaid')) {
          const msg =
            conv.language === 'en'
              ? `Prepaid switch isn't enabled for ${conv.brand} right now. Would you like a re-attempt slot instead?`
              : `${conv.brand} ke liye abhi prepaid switch enabled nahi hai. Kya hum re-attempt slot fix kar dein?`;
          pushReply(msg, 'action_disabled');
        } else {
          conv.pending_outcome = { action: 'prepaid' };
          conv.status = 'awaiting_confirmation';
          pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_prepaid_llm');
        }
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      } else if (llmResult.intent === 'rto') {
        conv.pending_outcome = { action: 'rto' };
        conv.status = 'awaiting_confirmation';
        pushReply(buildConfirmationPrompt(conv.pending_outcome, conv.language), 'confirm_rto_llm');
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      } else if (llmResult.intent === 'no_promise') {
        conv.outcome_action = 'no_promise';
        pushReply(llmResult.reply || noPromiseSafeReply(conv.language), 'llm_no_promise');
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      } else if (llmResult.intent === 'redirect') {
        conv.outcome_action = 'redirect';
        const fallbackRedirect =
          conv.language === 'hi'
            ? `मैं केवल आपके ${conv.brand} ऑर्डर (${conv.awb}) की डिलीवरी में मदद कर सकता हूँ। कृपया बताएं—आप किस दिन/समय पर डिलीवरी चाहते हैं?`
            : conv.language === 'hinglish'
              ? `Main sirf aapke ${conv.brand} order (${conv.awb}) ki delivery mein help kar sakta hoon. Please batayein—delivery kab reschedule karni hai?`
              : conv.language === 'ta'
                ? `உங்கள் ${conv.brand} ஆர்டர் (${conv.awb}) டெலிவரி குறித்து மட்டுமே உதவ முடியும். எந்த நாள் மற்றும் நேரத்தில் டெலிவரி வேண்டும்?`
                : `I can only help with your ${conv.brand} delivery (${conv.awb}). Would you like to pick a new delivery slot, update the address, or switch to prepaid?`;
        pushReply(llmResult.reply || fallbackRedirect, 'llm_redirect');
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      } else if (llmResult.reply) {
        pushReply(llmResult.reply, `llm_${llmResult.intent}`);
        this.store.upsertConversation(conv);
        return { conversation: conv, replies };
      }
      // Fall through to standard clarification prompt when LLM returns clarify with no reply
    }

    // 11. Graceful clarification prompt
    const clarify =
      conv.language === 'hi'
        ? 'माफ़ कीजिए, मैं ठीक से समझ नहीं पाया। कृपया बताएं: (1) नया दिन और समय, (2) सही पता व पिनकोड, (3) ऑनलाइन भुगतान लिंक, या (4) ऑर्डर रद्द करना है?'
        : conv.language === 'hinglish'
          ? 'Sorry, main samajh nahi paaya. Please reply karein: (1) new day & slot, (2) updated address + pincode, (3) online payment link, ya (4) cancel/RTO?'
          : conv.language === 'ta'
            ? 'மன்னிக்கவும், புரியவில்லை. (1) புதிய நாள்/நேரம், (2) சரியான முகவரி + பின்கோடு, (3) ஆன்லைன் கட்டணம், அல்லது (4) ரத்து (RTO) என்று தெரிவிக்கவும்.'
            : "Sorry, I didn't quite catch that. Would you like to (1) reschedule a day & slot, (2) update your address with pincode, (3) pay online via UPI, or (4) cancel/return the order?";
    pushReply(clarify, 'clarify');
    this.store.upsertConversation(conv);
    return { conversation: conv, replies };
  }

  /**
   * Enforces the strict policy from Ritu:
   * Send ONE reminder if no reply; on second check, hand off to ops desk (no spam).
   */
  runReminderSweep(now: Date = new Date(), reminderAfterMinutes = 15): { reminded: number; escalated: number } {
    const convs = this.store.listConversations();
    let reminded = 0;
    let escalated = 0;

    for (const conv of convs) {
      if (conv.opt_out || conv.takeover_active || conv.last_customer_at) continue;
      if (!conv.first_outbound_at) continue;
      if (!['active', 'reminder_sent'].includes(conv.status)) continue;

      const ageMins = (now.getTime() - Date.parse(conv.updated_at)) / 60_000;
      if (ageMins < reminderAfterMinutes) continue;

      if (conv.reminder_count === 0) {
        const text = buildReminderMessage(conv);
        this.store.addMessage({
          conversation_id: conv.id,
          sender: 'agent',
          text,
          masked_text: text,
          language: conv.language,
          tag: 'reminder_1',
        });
        conv.reminder_count = 1;
        conv.status = 'reminder_sent';
        conv.whatsapp_messages_sent += 1;
        conv.updated_at = now.toISOString();
        this.store.upsertConversation(conv);
        this.store.addTimelineEvent({
          awb: conv.awb,
          conversation_id: conv.id,
          event_type: 'reminder_sent',
          actor: 'agent',
          summary: 'Sent single follow-up reminder (policy max: 1).',
          metadata: { reminder_count: 1 },
        });
        reminded++;
      } else {
        conv.status = 'escalated_human';
        conv.outcome_action = 'no_reply';
        conv.updated_at = now.toISOString();
        this.store.upsertConversation(conv);
        this.store.addTimelineEvent({
          awb: conv.awb,
          conversation_id: conv.id,
          event_type: 'escalated_no_reply',
          actor: 'agent',
          summary: 'No reply after 1 reminder; handed off to Gurugram NDR desk (voice fallback available).',
          metadata: { reminder_count: conv.reminder_count },
        });
        escalated++;
      }
    }

    return { reminded, escalated };
  }
}
