import type { BrandConfig } from './types.js';

const now = () => new Date().toISOString();

export const DEFAULT_BRAND_CONFIGS: BrandConfig[] = [
  {
    brand: 'The Souled Store',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-102-7685',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Bombay Shaving Co',
    tone: 'crisp',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-202-4410',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'boAt',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-123-2628',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Lenskart Lite',
    tone: 'formal',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-111-111',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Sugar Cosmetics',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-209-9933',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Snitch',
    tone: 'crisp',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-258-7648',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Wakefit',
    tone: 'formal',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-103-9253',
    auto_rto_on_second_refusal: false,
    updated_at: now(),
  },
  {
    brand: 'Bewakoof',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-202-9090',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Plum',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-266-3100',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
  {
    brand: 'Mamaearth',
    tone: 'friendly',
    allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
    languages: ['en', 'hinglish', 'hi', 'ta'],
    support_phone: '1800-102-8080',
    auto_rto_on_second_refusal: true,
    updated_at: now(),
  },
];

export function fallbackBrandConfig(brand: string): BrandConfig {
  return (
    DEFAULT_BRAND_CONFIGS.find((b) => b.brand.toLowerCase() === brand.toLowerCase()) || {
      brand,
      tone: 'friendly',
      allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto'],
      languages: ['en', 'hinglish', 'hi', 'ta'],
      support_phone: '1800-102-3355',
      auto_rto_on_second_refusal: true,
      updated_at: now(),
    }
  );
}
