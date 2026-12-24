import type { PincodeInfo } from './types.js';

interface PrefixEntry {
  city: string;
  state: string;
  hub: string;
}

// Covers the 10 pilot cities plus 43+ major Indian city/hub prefixes
const PREFIX_MAP: Record<string, PrefixEntry> = {
  '110': { city: 'Delhi', state: 'Delhi NCR', hub: 'DEL-SOUTH-01' },
  '121': { city: 'Faridabad', state: 'Haryana', hub: 'FBD-HUB-01' },
  '122': { city: 'Gurugram', state: 'Haryana', hub: 'GGN-HUB-02' },
  '141': { city: 'Ludhiana', state: 'Punjab', hub: 'LDH-HUB-01' },
  '144': { city: 'Jalandhar', state: 'Punjab', hub: 'JUC-HUB-01' },
  '160': { city: 'Chandigarh', state: 'Chandigarh', hub: 'IXC-HUB-01' },
  '201': { city: 'Noida', state: 'Uttar Pradesh', hub: 'NOI-HUB-01' },
  '208': { city: 'Kanpur', state: 'Uttar Pradesh', hub: 'KNU-HUB-01' },
  '221': { city: 'Varanasi', state: 'Uttar Pradesh', hub: 'VNS-HUB-01' },
  '226': { city: 'Lucknow', state: 'Uttar Pradesh', hub: 'LKO-HUB-01' },
  '248': { city: 'Dehradun', state: 'Uttarakhand', hub: 'DED-HUB-01' },
  '282': { city: 'Agra', state: 'Uttar Pradesh', hub: 'AGR-HUB-01' },
  '302': { city: 'Jaipur', state: 'Rajasthan', hub: 'JAI-HUB-01' },
  '313': { city: 'Udaipur', state: 'Rajasthan', hub: 'UDR-HUB-01' },
  '342': { city: 'Jodhpur', state: 'Rajasthan', hub: 'JDH-HUB-01' },
  '360': { city: 'Rajkot', state: 'Gujarat', hub: 'RAJ-HUB-01' },
  '380': { city: 'Ahmedabad', state: 'Gujarat', hub: 'AMD-HUB-01' },
  '390': { city: 'Vadodara', state: 'Gujarat', hub: 'BDQ-HUB-01' },
  '395': { city: 'Surat', state: 'Gujarat', hub: 'STV-HUB-01' },
  '400': { city: 'Mumbai', state: 'Maharashtra', hub: 'BOM-HUB-03' },
  '403': { city: 'Panaji', state: 'Goa', hub: 'GOI-HUB-01' },
  '411': { city: 'Pune', state: 'Maharashtra', hub: 'PNQ-HUB-01' },
  '440': { city: 'Nagpur', state: 'Maharashtra', hub: 'NAG-HUB-01' },
  '452': { city: 'Indore', state: 'Madhya Pradesh', hub: 'IDR-HUB-01' },
  '462': { city: 'Bhopal', state: 'Madhya Pradesh', hub: 'BHO-HUB-01' },
  '492': { city: 'Raipur', state: 'Chhattisgarh', hub: 'RPR-HUB-01' },
  '500': { city: 'Hyderabad', state: 'Telangana', hub: 'HYD-HUB-02' },
  '530': { city: 'Visakhapatnam', state: 'Andhra Pradesh', hub: 'VTZ-HUB-01' },
  '560': { city: 'Bengaluru', state: 'Karnataka', hub: 'BLR-HUB-04' },
  '570': { city: 'Mysuru', state: 'Karnataka', hub: 'MYQ-HUB-01' },
  '575': { city: 'Mangaluru', state: 'Karnataka', hub: 'IXE-HUB-01' },
  '600': { city: 'Chennai', state: 'Tamil Nadu', hub: 'MAA-HUB-02' },
  '625': { city: 'Madurai', state: 'Tamil Nadu', hub: 'IXM-HUB-01' },
  '641': { city: 'Coimbatore', state: 'Tamil Nadu', hub: 'CJB-HUB-01' },
  '682': { city: 'Kochi', state: 'Kerala', hub: 'COK-HUB-01' },
  '695': { city: 'Thiruvananthapuram', state: 'Kerala', hub: 'TRV-HUB-01' },
  '700': { city: 'Kolkata', state: 'West Bengal', hub: 'CCU-HUB-01' },
  '713': { city: 'Asansol', state: 'West Bengal', hub: 'RDP-HUB-01' },
  '734': { city: 'Siliguri', state: 'West Bengal', hub: 'IXB-HUB-01' },
  '751': { city: 'Bhubaneswar', state: 'Odisha', hub: 'BBI-HUB-01' },
  '752': { city: 'Bhubaneswar', state: 'Odisha', hub: 'BBI-HUB-02' },
  '753': { city: 'Cuttack', state: 'Odisha', hub: 'CTC-HUB-01' },
  '754': { city: 'Cuttack', state: 'Odisha', hub: 'CTC-HUB-02' },
  '781': { city: 'Guwahati', state: 'Assam', hub: 'GAU-HUB-01' },
  '800': { city: 'Patna', state: 'Bihar', hub: 'PAT-HUB-01' },
  '831': { city: 'Jamshedpur', state: 'Jharkhand', hub: 'IXW-HUB-01' },
  '834': { city: 'Ranchi', state: 'Jharkhand', hub: 'IXR-HUB-01' },
};

// Official Indian Postal Zone fallback for serviceable 6-digit pincodes outside explicit city table
const POSTAL_ZONES: Record<string, { region: string; hub: string }> = {
  '1': { region: 'North (Delhi / Haryana / Punjab / HP / JK)', hub: 'DEL-REG-01' },
  '2': { region: 'North (UP / Uttarakhand)', hub: 'LKO-REG-01' },
  '3': { region: 'West (Rajasthan / Gujarat)', hub: 'AMD-REG-01' },
  '4': { region: 'West (Maharashtra / Goa / MP / CG)', hub: 'BOM-REG-01' },
  '5': { region: 'South (Telangana / AP / Karnataka)', hub: 'BLR-REG-01' },
  '6': { region: 'South (Tamil Nadu / Kerala / Puducherry)', hub: 'MAA-REG-01' },
  '7': { region: 'East (WB / Odisha / North-East)', hub: 'CCU-REG-01' },
  '8': { region: 'East (Bihar / Jharkhand)', hub: 'PAT-REG-01' },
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
  const zone = POSTAL_ZONES[fmt.cleaned[0]];
  if (zone) {
    return {
      pincode: fmt.cleaned,
      serviceable: true,
      city: `Postal Zone ${fmt.cleaned[0]}`,
      state: zone.region,
      hub: zone.hub,
      cod_allowed: true,
      source: 'local_directory',
    };
  }
  return {
    pincode: fmt.cleaned,
    serviceable: false,
    source: 'local_directory',
    reason: 'Pincode does not match a valid Indian postal zone (must start with 1–8).',
  };
}
