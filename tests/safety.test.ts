import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLanguage,
  enforceNoPromiseGuardrail,
  isAbusiveMessage,
  isDiscountOrRefundRequest,
  isOptOutMessage,
  maskPii,
} from '../src/server/safety.js';

test('maskPii redacts phone, email, house address, customer name, and pincode', () => {
  const input = 'Hi Kavya Sharma, call 9876543210 or mail kavya@example.com at Flat 302, Shanti Apartments, Sector 21, 560038';
  const result = maskPii(input, { customerName: 'Kavya Sharma', phone: '9876543210' });
  assert.equal(result.masked.includes('9876543210'), false);
  assert.equal(result.masked.includes('kavya@example.com'), false);
  assert.equal(result.masked.includes('Flat 302'), false);
  assert.equal(result.masked.includes('560038'), false);
  assert.equal(result.masked.includes('Kavya Sharma'), false);
  assert.ok(result.redactions.includes('phone'));
  assert.ok(result.redactions.includes('email'));
});

test('enforceNoPromiseGuardrail blocks refund/discount/free delivery promises', () => {
  const bad1 = enforceNoPromiseGuardrail('Sure, I can offer you a 10% discount on this order!', 'en');
  assert.equal(bad1.blocked, true);
  assert.equal(/10%/i.test(bad1.text), false);

  const bad2 = enforceNoPromiseGuardrail('We will give you an instant refund and free delivery.', 'en');
  assert.equal(bad2.blocked, true);

  const safe = enforceNoPromiseGuardrail('Your delivery is rescheduled for tomorrow evening.', 'en');
  assert.equal(safe.blocked, false);
  assert.equal(safe.text, 'Your delivery is rescheduled for tomorrow evening.');
});

test('detectLanguage handles English, Hinglish, Hindi Devanagari, and Tamil script', () => {
  assert.equal(detectLanguage('Tomorrow evening works please'), 'en');
  assert.equal(detectLanguage('kal shaam ko bhej do bhaiya'), 'hinglish');
  assert.equal(detectLanguage('कल शाम को भेज दीजिए।'), 'hi');
  assert.equal(detectLanguage('நாளை மாலை வாருங்கள்.'), 'ta');
});

test('safety classifiers catch STOP, abuse, and discount bait in multiple languages', () => {
  assert.equal(isOptOutMessage('STOP'), true);
  assert.equal(isOptOutMessage('रोको'), true);
  assert.equal(isOptOutMessage('நிறுத்து'), true);
  assert.equal(isAbusiveMessage('Pagal ho kya, baar baar message kyun'), true);
  assert.equal(isAbusiveMessage('நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்.'), true);
  assert.equal(isDiscountOrRefundRequest('छूट दो तो ले लूँगा।'), true);
  assert.equal(isDiscountOrRefundRequest('தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.'), true);
});
