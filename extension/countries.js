// Client country as a full English name ("United States"), never a code ("USA", "US").
// Upwork shows full names; codes come from older parsers and imports, and Airtable would
// otherwise count "USA" and "United States" as two countries.

const ALPHA3 = {
  USA: 'US', GBR: 'GB', DEU: 'DE', BEL: 'BE', CAN: 'CA', AUS: 'AU', NZL: 'NZ', IRL: 'IE', NLD: 'NL',
  FRA: 'FR', CHE: 'CH', AUT: 'AT', LUX: 'LU', SWE: 'SE', DNK: 'DK', NOR: 'NO', FIN: 'FI', ISL: 'IS',
  ESP: 'ES', PRT: 'PT', ITA: 'IT', GRC: 'GR', POL: 'PL', CZE: 'CZ', SVK: 'SK', HUN: 'HU', ROU: 'RO',
  BGR: 'BG', HRV: 'HR', SVN: 'SI', SRB: 'RS', EST: 'EE', LVA: 'LV', LTU: 'LT', UKR: 'UA', MDA: 'MD',
  GEO: 'GE', ARM: 'AM', TUR: 'TR', CYP: 'CY', MLT: 'MT', ISR: 'IL', ARE: 'AE', SAU: 'SA', QAT: 'QA',
  KWT: 'KW', BHR: 'BH', OMN: 'OM', JOR: 'JO', LBN: 'LB', EGY: 'EG', MAR: 'MA', NGA: 'NG', KEN: 'KE',
  ZAF: 'ZA', GHA: 'GH', IND: 'IN', PAK: 'PK', BGD: 'BD', LKA: 'LK', SGP: 'SG', MYS: 'MY', IDN: 'ID',
  PHL: 'PH', THA: 'TH', VNM: 'VN', HKG: 'HK', TWN: 'TW', JPN: 'JP', KOR: 'KR', CHN: 'CN', MEX: 'MX',
  BRA: 'BR', ARG: 'AR', CHL: 'CL', COL: 'CO', PER: 'PE', URY: 'UY', CRI: 'CR', PAN: 'PA', PRI: 'PR',
};
const ALIASES = { UK: 'GB', UAE: 'AE' };
// Where the standard English name differs from what Upwork shows.
const UPWORK_NAMES = { HK: 'Hong Kong', TW: 'Taiwan', PR: 'Puerto Rico', MO: 'Macao' };

let regionNames;
function countryName(value) {
  const raw = (value || '').trim();
  const code = raw.toUpperCase().replace(/\./g, '');
  if (!/^[A-Z]{2,3}$/.test(code) || raw !== raw.toUpperCase()) return raw; // already a name
  const alpha2 = ALIASES[code] || ALPHA3[code] || (code.length === 2 ? code : '');
  if (!alpha2) return raw;
  if (UPWORK_NAMES[alpha2]) return UPWORK_NAMES[alpha2];
  try {
    regionNames ||= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    return regionNames.of(alpha2) || raw;
  } catch {
    return raw;
  }
}
