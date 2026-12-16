// ═══════════════════════════════════════════════════════════
// GEOCODE ADDRESS — finishes a deal's address before it is looked up
// ═══════════════════════════════════════════════════════════
//
// Cold-call cards carry "100 Trails Cir, Nashville" with no state. Without the right state the geocoder picks a
// street somewhere else, and an in-area booking gets a red "outside service area" pin. Pure functions, no state:
// tested by scripts/test-geocode-address.mjs.

const STATES = {
  alabama:'AL', alaska:'AK', arizona:'AZ', arkansas:'AR', california:'CA', colorado:'CO', connecticut:'CT', delaware:'DE',
  'district of columbia':'DC', florida:'FL', georgia:'GA', hawaii:'HI', idaho:'ID', illinois:'IL', indiana:'IN', iowa:'IA',
  kansas:'KS', kentucky:'KY', louisiana:'LA', maine:'ME', maryland:'MD', massachusetts:'MA', michigan:'MI', minnesota:'MN',
  mississippi:'MS', missouri:'MO', montana:'MT', nebraska:'NE', nevada:'NV', 'new hampshire':'NH', 'new jersey':'NJ',
  'new mexico':'NM', 'new york':'NY', 'north carolina':'NC', 'north dakota':'ND', ohio:'OH', oklahoma:'OK', oregon:'OR',
  pennsylvania:'PA', 'rhode island':'RI', 'south carolina':'SC', 'south dakota':'SD', tennessee:'TN', texas:'TX', utah:'UT',
  vermont:'VT', virginia:'VA', washington:'WA', 'west virginia':'WV', wisconsin:'WI', wyoming:'WY',
};
const PROVINCES = ['AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT'];
const CODE = `(?:${[...Object.values(STATES), ...PROVINCES].join('|')})`;

const CODE_THEN_ZIP = new RegExp(`\\b${CODE}\\.?,?\\s+\\d{5}\\b`);
const COMMA_CODE = new RegExp(`,\\s*(${CODE})\\.?\\s*(?:,|$|\\d{5})`);
const CODE_AT_END = new RegExp(`\\s(${CODE})\\.?\\s*$`);
const ZIP_AT_END = /\S\s+\d{5}(?:-\d{4})?\W*$/;
const CA_POSTAL = /\b[A-Za-z]\d[A-Za-z]\s?\d[A-Za-z]\d\b/;

// A whole comma-separated piece that is a state's name, optionally with the country after it ("Alabama USA").
function stateNamed(piece){
  return STATES[piece.trim().toLowerCase().replace(/\s+(usa|u\.s\.a\.?|united states)$/, '')] || '';
}

// Does the address already say which state or province it is in? A five-digit HOUSE number ("15180 Old Hickory Blvd")
// is not a ZIP, and a direction ("SW Main St") is not a state.
export function hasState(addr){
  const a = String(addr || '').trim();
  if(CODE_THEN_ZIP.test(a) || ZIP_AT_END.test(a) || CA_POSTAL.test(a) || COMMA_CODE.test(a)) return true;
  // No comma before it: "Franklin TN" is a state, "100 Main St NE" and "12 OAK CT" are not.
  const end = a.match(CODE_AT_END);
  if(end && end[1] !== 'NE' && end[1] !== 'CT') return true;
  // "New York" and "Washington" at the end are as likely the city, so those still get the client's state.
  const pieces = a.split(',');
  const last = pieces.length > 1 ? stateNamed(pieces[pieces.length - 1]) : '';
  return !!last && last !== 'NY' && last !== 'WA';
}

// Two-letter state or province from a client's location, short or spelled out: "Franklin, TN", "Franklin, Tennessee",
// "Birmingham, Alabama USA". '' when it names none ("Greater Colorado Springs Area").
export function stateFromLocation(location){
  const loc = String(location || '').trim();
  const m = loc.match(new RegExp(`,\\s*(${CODE})\\b`)) || loc.match(new RegExp(`\\s(${CODE})\\s+\\d{5}\\b`));
  if(m) return m[1];
  const pieces = loc.split(',').slice(1);
  for(let i = pieces.length - 1; i >= 0; i--){ const st = stateNamed(pieces[i]); if(st) return st; }
  return '';
}

// The address to look up. areaState = the state the client's drawn service area sits in, used when the location names none.
// A street + city only ever gets the STATE: adding the client's city too made Geocodio read "100 Trails Cir, Nashville,
// Franklin, Tennessee" as 100 Doral Dr, Franklin (LawnValue, 2026-12-17) and "…, Davenport, Orlando, FL" as a street in
// Altamonte Springs (Timesavers Orlando, 2026-12-11). The whole location is only for a street with no city
// (an address that is just a city, "Colorado Springs", gets the state).
export function completeAddress(addr, location, areaState){
  const a = String(addr || '').trim();
  if(!a || hasState(a)) return a;
  const loc = String(location || '').trim();
  const st = stateFromLocation(loc) || areaState || '';
  if(st && (a.includes(',') || !/\d/.test(a))) return a + ', ' + st;
  if(loc) return a + ', ' + loc + (st && !stateFromLocation(loc) ? ', ' + st : '');
  return st ? a + ', ' + st : a;
}
