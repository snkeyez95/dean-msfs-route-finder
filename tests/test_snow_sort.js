'use strict';
// v6.42.0 — Plan a Flight "Sort: Snow (both ends first)" + ❄ marker on the weather pill (Dean 2026-12-17).
// Runs the REAL getRoutes / snowLevel / getWxPill out of index.html, plus the real sort dropdown markup.
const X = require('./lib/extract.js');
const T = X.runner('snow sort + ❄ pill:');

const src = [
  X.html.split(/\r?\n/).filter(l => /^const BLOCK_PAD_MIN=|^function blockLen\(/.test(l)).join('\n'),
  X.sliceBetween('const REGION_PREFIXES', 'function getRoutes('),
  X.grab('getRoutes'),
  X.sliceBetween('const DUR_BANDS', 'function setRegion('),
  X.sliceBetween('const WX_PRECIP', 'function getWorstCategory('),
  X.grab('metarObsAgeMin'), X.grab('getWxPill'),
].join('\n');

function mk(S, sortVal) {
  const els = { 'sort-f': { value: sortVal } };
  const document = { getElementById: id => els[id] || null, querySelectorAll: () => [] };
  const f = new Function('S', 'document', 'window', 'RLOG', 'METAR_STALE_MIN', 'VSCORE', 'vscoreFor', 'getActiveFleet', 'fleetCodesFor', 'renderRoutes',
    '"use strict";' + src + '\nreturn {getRoutes, snowLevel, getWxPill};');
  return f(S, document, { api: { saveConfig() {} } }, () => {}, 180, { on: false }, () => null,
    () => new Set(['a320']), () => new Set(), () => {});
}
const now = Math.floor(Date.now() / 1000);
const M = (wx, ageMin) => ({ wxString: wx, fltCat: 'IFR', obsTime: now - (ageMin || 10) * 60, rawOb: 'X' });
const R = (id, dep, arr, air) => ({ id, departure_airport: dep, arrival_airport: arr, aircraft_type: 'a320', flight_length: String(air || 60) });

const metar = {
  KBOS: M('+SN BLSN'), KORD: M('-SN'), KDEN: M('SN'), KDTW: M('-RA BR'), KMSP: M('FZRA'),
  KBUF: M('SN', 300), KMKE: M('VCBLSN'), KSEA: M('PL'), KANC: M('SG'), KPHX: M(''),
};
const S = { cfg: {}, mode: '0', dirFilter: 'either', acft: 'all', regionFilter: 'all', acFilter: '', freshOnly: false,
  allRows: [], metarCache: metar, routeRegistry: {
    a: R('a', 'KPHX', 'KDTW', 30),   // no snow
    b: R('b', 'KORD', 'KPHX', 40),   // dep -SN
    c: R('c', 'KBOS', 'KDEN', 90),   // both, heavy
    d: R('d', 'KPHX', 'KDEN', 50),   // arr SN
    e: R('e', 'KORD', 'KDEN', 20),   // both, lighter than c
    f: R('f', 'KBUF', 'KPHX', 10),   // stale snow → none
    g: R('g', 'KMSP', 'KSEA', 15),   // freezing rain + ice pellets → none
  } };

console.log('snow level per METAR:');
{
  const m = mk(S, 'snow');
  T('+SN plus a separate blowing-snow group = 4 (both count)', m.snowLevel(metar.KBOS) === 4, m.snowLevel(metar.KBOS));
  T('-SN = 1, SN = 2', m.snowLevel(metar.KORD) === 1 && m.snowLevel(metar.KDEN) === 2);
  T('rain, freezing rain, ice pellets = 0 (not snow)', m.snowLevel(metar.KDTW) === 0 && m.snowLevel(metar.KMSP) === 0 && m.snowLevel(metar.KSEA) === 0);
  T('report over 3 h old = 0', m.snowLevel(metar.KBUF) === 0);
  T('snow grains = 1, blowing snow nearby = 0.5', m.snowLevel(metar.KANC) === 1 && m.snowLevel(metar.KMKE) === 0.5);
  T('no METAR = 0', m.snowLevel(undefined) === 0);
}

console.log('sort order:');
{
  const ids = mk(S, 'snow').getRoutes().map(r => r.id).join();
  T('both ends first (heavier first), then one end (heavier first), then none by duration', ids === 'c,e,d,b,f,g,a', ids);
  const dur = mk(S, 'dur').getRoutes().map(r => r.id).join();
  T('Duration sort untouched', dur === 'f,g,e,a,b,d,c', dur);
}

console.log('pill + dropdown (what Dean sees):');
{
  const m = mk(S, 'snow');
  const p = id => m.getWxPill(S.routeRegistry[id], 9);
  T('both ends → ❄❄ and tooltip says both', p('c').includes('&#10052;&#10052; ') && p('c').includes('Snow at both ends'));
  T('departure only → one ❄, tooltip names the airport', /&#10052; &#9679;/.test(p('b')) && !p('b').includes('&#10052;&#10052;') && p('b').includes('Snow at departure (KORD)'));
  T('arrival only → tooltip names arrival', p('d').includes('Snow at arrival (KDEN)'));
  T('no snow → no ❄', !p('a').includes('&#10052;') && !p('g').includes('&#10052;') && !p('f').includes('&#10052;'));
  const sel = X.html.match(/<select id="sort-f"[\s\S]*?<\/select>/)[0];
  T('dropdown offers "Sort: Snow (both ends first)" right after Best weather',
    /value="wx-best">[^<]*<\/option>\s*<option value="snow">Sort: Snow \(both ends first\)<\/option>/.test(sel));
  T('Free Route list uses the same snow sort', (X.html.match(/if\(srt==='snow'\)\{const d=snowCmp\(a,b\);if\(d\)return d;\}/g) || []).length === 2);
}
T.done();
