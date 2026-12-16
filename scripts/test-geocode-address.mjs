// node scripts/test-geocode-address.mjs — finishing a deal's address before the map looks it up (js/geocode-address.js),
// and reading a client's state off its drawn area (js/county-hover.js).
import { readFileSync } from 'node:fs';
import { hasState, stateFromLocation, completeAddress } from '../js/geocode-address.js';
globalThis.fetch = async (u) => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL(u), 'utf8')) });
const { stateOfArea } = await import('../js/county-hover.js');
let n = 0, fail = 0;
const eq = (got, want, m) => { n++; if (got === want) console.log('  ok  ' + m); else { fail++; console.log(`  FAIL ${m}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };

eq(completeAddress('100 Trails Cir, Nashville', 'Franklin, Tennessee'), '100 Trails Cir, Nashville, TN', 'LawnValue: spelled-out state adds only the state');
eq(completeAddress('101 Champions Vue Loop, Davenport', 'Orlando, FL'), '101 Champions Vue Loop, Davenport, FL', 'Timesavers Orlando still right');
eq(completeAddress('15180 Old Hickory Blvd, Nashville', 'Franklin, TN'), '15180 Old Hickory Blvd, Nashville, TN', 'five-digit house number is not a ZIP');
eq(completeAddress('100 SW Main St, Portland', 'Portland, OR'), '100 SW Main St, Portland, OR', 'a direction is not a state');
eq(completeAddress('5 Pikes Peak Ave, Fountain', 'Greater Colorado Springs Area', 'CO'), '5 Pikes Peak Ave, Fountain, CO', 'location names no state: the drawn area does');
eq(completeAddress('12 Peachtree St, Atlanta', '', 'GA'), '12 Peachtree St, Atlanta, GA', 'blank location: the drawn area');
eq(completeAddress('1815 Reedy Way', 'Franklin, Tennessee'), '1815 Reedy Way, Franklin, Tennessee', 'street with no city gets the whole location');
eq(completeAddress('12 Oak St', 'Maple Valley', 'WA'), '12 Oak St, Maple Valley, WA', 'street with no city, location with no state');
eq(completeAddress('Colorado Springs', 'Greater Colorado Springs Area', 'CO'), 'Colorado Springs, CO', 'just a city gets the state');
eq(completeAddress('1 Main St, Nashville', ''), '1 Main St, Nashville', 'nothing known: left alone');
for (const a of ['1 Main St, Nashville, TN', '1 Main St, Nashville, TN 37206', '1 Main St Nashville TN', '845 W Madison St, Franklin, KY 42134', '1 Main St, Nashville, Tennessee', '1 Main St, Nashville 37206', '4440 Brock Rd, Goodwood, ON L9P 1R4', '1 Elm St, Omaha, NE'])
  eq(hasState(a), true, 'has a state: ' + a);
for (const a of ['15180 Old Hickory Blvd', '100 Main St NE', '12 OAK CT', '5 NE 4th Ave, Delray Beach', '5 Broadway, New York', ''])
  eq(hasState(a), false, 'no state: ' + a);
for (const [l, w] of [['Franklin, Tennessee', 'TN'], ['Sacramento, California', 'CA'], ['Birmingham, Alabama USA', 'AL'], ['Orlando & Ocala, FL', 'FL'], ['843 Washington Ave Carnegie PA 15106', 'PA'], ['4440 Brock Rd, Goodwood, ON L9P 1R4', 'ON'], ['Maple Valley', ''], ['Greater Houston, United States, North America', ''], [null, '']])
  eq(stateFromLocation(l), w, 'location ' + l);
const box = (x0, y0, x1, y1) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
eq(await stateOfArea(box(-87.01, 35.69, -86.27, 36.26)), 'TN', 'area over Nashville');
eq(await stateOfArea(box(-124.05, 44.67, -121.98, 46.0)), 'OR', 'area across Oregon and Washington: the bigger share');
eq(await stateOfArea(box(-79.89, 43.9, -79.3, 44.26)), '', 'Canadian area matches no US state');
eq(await stateOfArea(null), '', 'no area');

console.log(`\n${n - fail} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
