import type { PincodeInfo } from './types.js';

interface PrefixEntry {
  city: string;
  state: string;
  hub: string;
}

// Covers the 10 pilot cities plus major Indian metro prefixes
const PREFIX_MAP: Record<string, PrefixEntry> = {
  '110': { city: 'Delhi', state: 'Delhi NCR', hub: 'DEL-SOUTH-01' },
  '122': { city: 'Gurugram', state: 'Haryana', hub: 'GGN-HUB-02' },
  '201': { city: 'Noida', state: 'Uttar Pradesh', hub: 'NOI-HUB-01' },
  '226': { city: 'Lucknow', state: 'Uttar Pradesh', hub: 'LKO-HUB-01' },
  '302': { city: 'Jaipur', state: 'Rajasthan', hub: 'JAI-HUB-01' },
  '400': { city: 'Mumbai', state: 'Maharashtra', hub: 'BOM-HUB-03' },
  '411': { city: 'Pune', state: 'Maharashtra', hub: 'PNQ-HUB-01' },
  '500': { city: 'Hyderabad', state: 'Telangana', hub: 'HYD-HUB-02' },
  '560': { city: 'Bengaluru', state: 'Karnataka', hub: 'BLR-HUB-04' },
  '600': { city: 'Chennai', state: 'Tamil Nadu', hub: 'MAA-HUB-02' },
  '641': { city: 'Coimbatore', state: 'Tamil Nadu', hub: 'CJB-HUB-01' },
  '700': { city: 'Kolkata', state: 'West Bengal', hub: 'CCU-HUB-01' },
  '800': { city: 'Patna', state: 'Bihar', hub: 'PAT-HUB-01' },
  '380': { city: 'Ahmedabad', state: 'Gujarat', hub: 'AMD-HUB-01' },
};

// Explicitly unserviceable sample pincodes for testing / demo
const UNSERVICEABLE_PINCODES = new Set(['110099', '400099', '560099', '600099', '999999', '000000']);

export function validatePincodeFormat(raw: string): { valid: boolean; cleaned: string; reason?: string } {
  const cleaned = raw.replace(/\D/g, '');
  if (cleaned.length !== 6) {
    return {
      valid: false,
      cleaned,
      reason: `Pincode must be exactly 6 digits (got ${cleaned.length}).`,
    };
  }
  if (!/^[1-8]\d{5}$/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      reason: 'Pincode does not match a valid Indian postal zone (must start with 1–8).',
    };
  }
  return { valid: true, cleaned };
}

export function lookupLocalPincode(raw: string): PincodeInfo {
  const fmt = validatePincodeFormat(raw);
  if (!fmt.valid) {
    return {
      pincode: fmt.cleaned,
      serviceable: false,
      source: 'format_check',
      reason: fmt.reason,
    };
  }
  if (UNSERVICEABLE_PINCODES.has(fmt.cleaned)) {
    return {
      pincode: fmt.cleaned,
      serviceable: false,
      source: 'local_directory',
      reason: 'This pincode is currently outside Dellivery COD service coverage.',
    };
  }
  const prefix = fmt.cleaned.slice(0, 3);
  const match = PREFIX_MAP[prefix];
  if (match) {
    return {
      pincode: fmt.cleaned,
      serviceable: true,
      city: match.city,
      state: match.state,
      hub: match.hub,
      cod_allowed: true,
      source: 'local_directory',
    };
  }
  return {
    pincode: fmt.cleaned,
    serviceable: false,
    source: 'local_directory',
    reason: 'Pincode not found in pilot serviceable zones.',
  };
}
