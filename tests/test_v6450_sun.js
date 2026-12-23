'use strict';
// v6.45.0 — sunrise / sunset / golden-hour / night tags. Guards:
//   1. The sun math: known sunrise / noon / sunset / night moments, both hemispheres.
//   2. index.html's copy (Plan a Flight) gives the SAME answers as perf/native/sun.js.
//   3. Takeoff / landing from the telemetry phase column; the clock choice (PC vs a custom sim time).
//   4. SimConnect: the sim-clock stream is its own definition, re-attached on reconnect, never the 1 Hz one.
//   5. A real flight filed end-to-end (throwaway folder): index entry + report Light chip.
//   6. The launch backfill tags old flights (copies of real ones, throwaway folder) and the dashboard
//      gets the Light column, data-sun rows and the filter.
//   7. Plan a Flight: the sort, the dep/arr marker (real page functions).
//   8. Sidebar: no sideways scrollbar; a 4-digit count shows as 1.3k.
// Dean's real Sessions are only READ (copied into temp folders); nothing there is written.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner('v6.45.0 sunrise / sunset / golden hour');
const ROOT = path.resolve(__dirname, '..');
const SUN = require('../perf/native/sun.js');
const html = X.html;

console.log('\n1. sun math (known moments):');
const LON = [51.5, -0.12], SYD = [-33.87, 151.21];
const el = (ll, iso) => SUN.sunElevation(ll[0], ll[1], Date.parse(iso));
const tag = (ll, iso) => SUN.sunTag(ll[0], ll[1], Date.parse(iso));
T('London midsummer sunrise 03:43 UTC: sun at the horizon (-0.8°), tagged sunrise', Math.abs(el(LON, '2026-06-21T03:43:00Z') + 0.83) < 0.5 && tag(LON, '2026-06-21T03:43:00Z') === 'sunrise');
T('London midsummer noon: sun ~62°, daylight', Math.abs(el(LON, '2026-06-21T12:05:00Z') - 62) < 1 && tag(LON, '2026-06-21T12:05:00Z') === 'day');
T('London midwinter sunset 15:54 UTC: tagged sunset', tag(LON, '2026-12-21T15:54:00Z') === 'sunset');
T('London 23:30 UTC midsummer: night', tag(LON, '2026-06-21T23:30:00Z') === 'night');
T('Sydney (southern hemisphere) Dec 21 sunrise ~18:42 UTC prior day: sunrise', tag(SYD, '2026-12-20T18:42:00Z') === 'sunrise');
T('band edges: +5.9° is golden, +6.1° is day', (() => {
  // walk London's morning on Jun 21 a minute at a time and check the label flips at +6°
  let t = Date.parse('2026-06-21T03:00:00Z'), ok = true;
  for (let i = 0; i < 180; i++, t += 60000) { const e = SUN.sunElevation(LON[0], LON[1], t), g = SUN.sunTag(LON[0], LON[1], t);
    if (e > 6.01 && g !== 'day') ok = false; if (e < 5.99 && e > -5.99 && g !== 'sunrise') ok = false; }
  return ok; })());
T('missing position or time = no tag (never a guess)', SUN.sunTag(null, 1, Date.now()) === null && SUN.sunTag(1, 1, null) === null);

console.log('\n2. Plan a Flight copy == perf/native/sun.js:');
const page = new Function(X.grab('sunElev') + ';' + 'const SUN_BAND_DEG=6;' + X.grab('sunTagAt') + '; return {sunElev, sunTagAt};')();
let maxD = 0, tagMis = 0;
for (let i = 0; i < 5000; i++) {
  const lat = -70 + Math.random() * 140, lon = -180 + Math.random() * 360, ms = Date.parse('2026-01-01T00:00:00Z') + Math.random() * 400 * 86400e3;
  maxD = Math.max(maxD, Math.abs(page.sunElev(lat, lon, ms) - SUN.sunElevation(lat, lon, ms)));
  if (page.sunTagAt(lat, lon, ms) !== SUN.sunTag(lat, lon, ms)) tagMis++;
}
T('5,000 random places/times: same sun height (< 1e-9°) and same tag', maxD < 1e-9 && tagMis === 0, 'maxΔ ' + maxD + ' · tag mismatches ' + tagMis);
T('same 6° band on both sides', /const SUN_BAND_DEG=6/.test(html) && SUN.BAND_DEG === 6);

console.log('\n3. takeoff / landing + which clock:');
const rows = [['ground', 0], ['ground', 300], ['climb', 301], ['cruise', 900], ['ground', 901], ['cruise', 902], ['descent', 3000], ['ground', 3600], ['ground', 3900]]
  .map(([phase, s]) => ({ phase, wall_ms: s * 1000 }));
const ft = SUN.flightTimes(rows);
T('takeoff = first airborne row (301 s); landing = first ground row after the LAST airborne one (3600 s), a 1-s mid-air blip ignored', ft && ft.takeoffS === 301 && ft.landingS === 3600, JSON.stringify(ft));
T('a flight that never left the ground has no times', SUN.flightTimes([{ phase: 'ground', wall_ms: 0 }, { phase: 'ground', wall_ms: 5000 }]) === null);
T('array-shaped capture rows read by column name', JSON.stringify(SUN.rowsFrom([[1000, 'climb']], ['wall_ms', 'phase'])) === JSON.stringify([{ wall_ms: 1000, phase: 'climb' }]));
const base = { startMs: Date.parse('2026-12-21T15:00:00Z'), takeoffS: 600, landingS: 4200, depLL: LON, arrLL: LON };
const pc = SUN.flightSun(base);
T('PC clock (live time): London takeoff 15:10 UTC Dec 21 = sunset, landing 16:10 = sunset/twilight band', pc.basis === 'pc' && pc.dep === 'sunset' && pc.v === SUN.SUN_V, JSON.stringify(pc));
T('sim clock 10 min off = still the PC clock (live time drifts a little)', SUN.flightSun(Object.assign({}, base, { simOffsetS: 600 })).basis === 'pc');
const sim = SUN.flightSun(Object.assign({}, base, { simOffsetS: -6 * 3600 }));
T('sim clock set 6 h back (custom time) = sim clock used: takeoff becomes daylight, marked "sim"', sim.basis === 'sim' && sim.dep === 'day', JSON.stringify(sim));
T('older flight without a phase log = marked approximate', SUN.flightSun(Object.assign({}, base, { approx: true })).approx === true);
T('labels are plain WORDS, no sunrise/sunset pictures (colourblind-safe); daylight shows nothing', SUN.sunText({ dep: 'sunrise', arr: 'sunset' }) === 'Sunrise dep · Sunset arr' && SUN.sunText({ dep: 'day', arr: 'day' }) === '');
const clk = new SUN.SimClock(); const now = Date.parse('2026-12-22T10:00:00Z');
for (let i = 0; i < 9; i++) clk.update(10 * 3600 + 3 * 3600 + i, 22, 12, 2026, now + i * 1000);   // sim 3 h ahead
clk.update(5, 0, 13, 2026, now);   // garbage (month 13) ignored
T('SimClock: median gap to the PC clock (+3 h = 10800 s), bad dates ignored', clk.offsetS() === 10800, clk.offsetS());
T('SimClock with no samples = null (nothing stored)', new SUN.SimClock().offsetS() === null);

console.log('\n4. SimConnect wiring:');
const SC = require('../perf/native/simconnect.js');
const defs = [], reqs = []; let handler = null;
const fake = { addToDataDefinition: (id, name, unit) => defs.push([id, name, unit]), requestDataOnSimObject: (req, def, obj, period) => reqs.push([req, def, period]),
  on: (ev, fn) => { if (ev === 'simObjectData') handler = fn; } };
const got = []; SC.attachSimClockSampler(fake, { update: (...a) => got.push(a) });
T('own definition id 4 (never the 1 Hz stream id 1) with ZULU TIME + day/month/year', defs.length === 4 && defs.every(d => d[0] === 4) && defs[0][1] === 'ZULU TIME');
T('requested once a second', reqs.length === 1 && reqs[0][0] === 4 && reqs[0][2] === require('node-simconnect').SimConnectPeriod.SECOND);
const buf = vals => { let i = 0; return { readFloat64: () => vals[i++] }; };
handler({ requestID: 1, data: buf([1, 2, 3, 4]) });
handler({ requestID: 4, data: buf([3600, 22, 12, 2026]) });
T('reads only its own request; other streams are left alone', got.length === 1 && got[0][0] === 3600 && got[0][3] === 2026);
const scSrc = fs.readFileSync(path.join(ROOT, 'perf/native/simconnect.js'), 'utf8');
T('re-attached after a mid-flight reconnect', /if \(this\._clock\) \{ try \{ attachSimClockSampler\(handle, this\._clock\)/.test(scSrc));
const capSrc = fs.readFileSync(path.join(ROOT, 'perf/native/capture.js'), 'utf8');
T('capture stores settings.sim_clock_offset_s before filing', /sampler\.enableSimClock\(simClock\)/.test(capSrc) && capSrc.indexOf('settings.sim_clock_offset_s = off') < capSrc.indexOf('const sessionDir = fileSession('));
T('a sim that throws on the new variables can not break the capture (wrapped)', /function attachSimClockSampler[\s\S]{0,200}try \{/.test(scSrc));

console.log('\n5. a real flight filed end-to-end (throwaway folder):');
const KD = path.join(X.APP_DATA, 'Sessions', '2026-12-21', '2239_TLOD100_OLOD120');
const DB = path.join(X.APP_DATA, 'airport_db.json');
if (fs.existsSync(path.join(KD, 'frametimes.csv')) && fs.existsSync(DB)) {
  const { fileSession } = require('../perf/native/engine.js');
  const { readTelemetry } = require('../perf/native/report_charts.js');
  const COLS = ['wall_ms', 'phase', 'alt_ft', 'vram_mb', 'sys_ram_pct', 'sys_cpu_pct', 'top_proc', 'top_proc_cpu', 'gspeed_kt', 'vatsim_traffic', 'udp_total', 'udp_top', 'fg_proc', 'gpu_temp_c', 'gpu_throttle', 'cpu_mhz'];
  const summary = JSON.parse(fs.readFileSync(path.join(KD, 'summary.json'), 'utf8'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-sun-file-'));
  try {
    const sessions = path.join(tmp, 'Sessions'); fs.mkdirSync(sessions); fs.copyFileSync(DB, path.join(tmp, 'airport_db.json'));
    const rawCsv = path.join(tmp, '_capture_tmp.csv'); fs.copyFileSync(path.join(KD, 'frametimes.csv'), rawCsv);
    const telRows = readTelemetry(KD).map(r => COLS.map(c => r[c] == null ? '' : r[c]));
    const start = new Date(String(summary.timestamp));
    const dir = fileSession({ rawCsvPath: rawCsv, settings: JSON.parse(JSON.stringify(summary.settings)), vram: summary.vram,
      startedAt: start, telemetryRows: telRows, phaseLog: [], recordingWallStart: start.getTime() / 1000,
      stopTrimS: summary.smoothness.stop_trim_s, brakeAnchorS: null, driverVersion: summary.driver_version,
      simVersion: summary.sim_version, sessionsDir: sessions });
    const idx = JSON.parse(fs.readFileSync(path.join(sessions, 'index.json'), 'utf8'));
    const e = idx.sessions[idx.sessions.length - 1];
    T('index entry carries sun {dep, arr, basis:"pc"} for the EGKK→EIDW flight', e.sun && e.sun.basis === 'pc' && e.sun.dep && e.sun.arr, JSON.stringify(e.sun));
    T('Dec 21 22:39 local takeoff (04:39 UTC) from Gatwick = night', e.sun && e.sun.dep === 'night');
    const rep = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
    T('SURFACE report header: a "Light" chip reading "Night dep · Night arr"', /<span class="chip">Light <b><span title="Takeoff: night[^"]*">Night dep · Night arr<\/span><\/b><\/span>/.test(rep));
    const s2 = JSON.parse(JSON.stringify(summary.settings)); s2.sim_clock_offset_s = 8 * 3600;
    const raw2 = path.join(tmp, '_capture_tmp2.csv'); fs.copyFileSync(path.join(KD, 'frametimes.csv'), raw2);
    fileSession({ rawCsvPath: raw2, settings: s2, vram: summary.vram, startedAt: new Date(start.getTime() + 60000), telemetryRows: telRows, phaseLog: [],
      recordingWallStart: start.getTime() / 1000, stopTrimS: summary.smoothness.stop_trim_s, brakeAnchorS: null, driverVersion: summary.driver_version,
      simVersion: summary.sim_version, sessionsDir: sessions });
    const e2 = JSON.parse(fs.readFileSync(path.join(sessions, 'index.json'), 'utf8')).sessions.pop();
    T('same flight on a sim clock set 8 h ahead (custom time): sim clock used, Gatwick takeoff in daylight', e2.sun && e2.sun.basis === 'sim' && e2.sun.dep === 'day', JSON.stringify(e2.sun));
  } catch (err) { T('filing crashed: ' + err.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (flight or airport list not on this machine)');

console.log('\n6. launch backfill + dashboard (copies of real flights, throwaway folder):');
const SD = path.join(X.APP_DATA, 'Sessions');
if (fs.existsSync(path.join(SD, 'index.json')) && fs.existsSync(DB)) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-sun-bf-'));
  try {
    const realIdx = JSON.parse(fs.readFileSync(path.join(SD, 'index.json'), 'utf8'));
    const pick = f => realIdx.sessions.find(s => s.folder === f);
    // one old flight without telemetry, the KPDX sunrise departure, the EGLL sunset departure
    const want = ['2026-06-13\\1321_TLOD80_OLOD120'].concat(realIdx.sessions.filter(s => /KPDX-KSFO|EGLL-EDDV/.test(s.route || '')).map(s => s.folder).slice(0, 2));
    const chosen = want.map(pick).filter(Boolean);
    const sessions = path.join(tmp, 'Sessions'); fs.mkdirSync(sessions); fs.copyFileSync(DB, path.join(tmp, 'airport_db.json'));
    for (const s of chosen) {
      const src = path.join(SD, s.folder), dst = path.join(sessions, s.folder); fs.mkdirSync(dst, { recursive: true });
      for (const f of ['summary.json', 'telemetry.csv', 'phases_ext.json']) if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(dst, f));
    }
    const idx = { sessions: chosen.map(s => { const c = JSON.parse(JSON.stringify(s)); delete c.sun; return c; }) };
    fs.writeFileSync(path.join(sessions, 'index.json'), JSON.stringify(idx));
    require('../perf/native/backfill_phases.js').runBackfill(sessions, []);
    const out = JSON.parse(fs.readFileSync(path.join(sessions, 'index.json'), 'utf8')).sessions;
    T('every copied flight got a sun record (' + chosen.length + ' flights)', out.length === chosen.length && out.every(s => s.sun && s.sun.v === SUN.SUN_V), JSON.stringify(out.map(s => s.sun)));
    const old = out.find(s => /1321_TLOD80/.test(s.folder));
    T('the June 13 flight (no phase log) is tagged and marked approximate', !old || (old.sun && old.sun.approx === true));
    const pdx = out.find(s => /KPDX-KSFO/.test(s.route || ''));
    T('KPDX→KSFO Nov 20: sunrise departure', !pdx || (pdx.sun && pdx.sun.dep === 'sunrise'), pdx && JSON.stringify(pdx.sun));
    const lhr = out.find(s => /EGLL-EDDV/.test(s.route || ''));
    T('EGLL→EDDV Dec 11: sunset departure', !lhr || (lhr.sun && lhr.sun.dep === 'sunset'), lhr && JSON.stringify(lhr.sun));
    const dash = fs.readFileSync(path.join(sessions, 'combined_report.html'), 'utf8');
    T('SURFACE dashboard rebuilt with the Light column', /<th>Light<\/th>/.test(dash) && /data-dash-v="3"/.test(dash));
    T('SURFACE dashboard rows carry data-sun (KPDX row: "sunrise")', /data-sun="sunrise[^"]*"/.test(dash));
    T('SURFACE dashboard has the Light filter (Golden hour / Sunrise departure / Sunset arrival / either-end / Night)', /id="sunFilter"/.test(dash) && /value="golden"/.test(dash) && /value="dep-sunrise">Sunrise departure/.test(dash) && /value="arr-sunset">Sunset arrival/.test(dash) && /value="night"/.test(dash));
    T('SURFACE rows carry each end separately (data-sun-dep / data-sun-arr)', /data-sun-dep="sunrise"/.test(dash) && /data-sun-arr="[a-z]+"/.test(dash));
    T('second run changes nothing (no recompute once tagged)', (() => { const before = fs.readFileSync(path.join(sessions, 'index.json'), 'utf8');
      require('../perf/native/backfill_phases.js').runBackfill(sessions, []); return fs.readFileSync(path.join(sessions, 'index.json'), 'utf8') === before; })());
    // the filter itself, run on the real dashboard script against a tiny DOM
    const rowsDom = [{ s: 'sunrise' }, { s: 'sunset night' }, { s: '' }, { s: 'night' }].map(r => ({ attrs: { 'data-sun': r.s, 'data-tlod': 'n/a', 'data-primary': '1' }, style: {},
      getAttribute(k) { return this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; } }));
    const els = {}; const getEl = id => (els[id] = els[id] || { innerHTML: '', textContent: '', style: {}, classList: { toggle() {} }, addEventListener() {}, value: '' });
    const doc = { getElementById: getEl, querySelectorAll: q => q === '#tbody tr' ? rowsDom : [] };
    const win = {}; const DD = { p99: [], vram: [], tlods: [], counts: {}, acs: [] };
    const A = require('../perf/native/report_assets.js');
    try { new Function('window', 'document', 'DD', 'localStorage', A.DASH_JS)(win, doc, DD, { getItem: () => null, setItem() {} }); } catch (e) { /* charts need more DOM; the filter hook is set before that */ }
    if (win.setSunFilter) {
      win.setSunFilter('golden');
      T('SURFACE filter "Golden hour" shows sunrise + sunset rows only', rowsDom.map(r => r.style.display).join(',') === ',,none,none' && els.sunCount.textContent === '2 flights', rowsDom.map(r => r.style.display).join(','));
      rowsDom[0].attrs['data-sun-dep'] = 'sunrise'; rowsDom[1].attrs['data-sun-dep'] = 'sunset'; rowsDom[1].attrs['data-sun-arr'] = 'night';
      win.setSunFilter('dep-sunrise');
      T('SURFACE filter "Sunrise departure" shows only the sunrise-departure row', rowsDom.map(r => r.style.display).join(',') === ',none,none,none');
      win.setSunFilter('night');
      T('SURFACE filter "Night" shows the two night rows', rowsDom.map(r => r.style.display).join(',') === 'none,,none,');
    } else T('dashboard script exposes setSunFilter', false);
  } catch (err) { T('backfill crashed: ' + err.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (no flight data on this machine)');

console.log('\n7. Plan a Flight sort + marker (real page functions):');
const LL = { EGLL: [51.47, -0.454], KJFK: [40.64, -73.78], EDDV: [52.46, 9.68], KLAX: [33.94, -118.41] };
const pf = new Function('_aptLL', 'const SUN_BAND_DEG=6, SUN_PREP_MIN=30;' + X.grab('sunElev') + X.grab('sunTagAt') + 'let _sunCache=new Map(), _sunMin=-1;'
  + X.grab('routeSun') + 'const _sunGold=t=>t===\'sunrise\'||t===\'sunset\';' + X.grab('sunCmp') + X.grab('sunMark') + '; return {routeSun, sunCmp, sunMark};')(ic => LL[ic] || null);
// "now" = 15:05 UTC Dec 11: takeoff 15:35 from Heathrow (sunset ~15:51) — EGLL→EDDV (60 min) lands in the dark
const NOW = Date.parse('2026-12-11T15:05:00Z');
const r1 = { departure_airport: 'EGLL', arrival_airport: 'EDDV', flight_length: 60 };
const s1 = pf.routeSun(r1, NOW);
T('takeoff = now + 30 min, landing = takeoff + air time', s1.toMs === NOW + 1800e3 && s1.ldMs === s1.toMs + 3600e3);
T('Heathrow 15:35 UTC Dec 11 = sunset departure', s1.dep.tag === 'sunset', JSON.stringify(s1.dep));
const realNow = Date.now; Date.now = () => NOW;
try {
  const mk = pf.sunMark(r1);
  T('SURFACE marker reads "Sunset dep" in words, with a tooltip (takeoff time + sun height)', />Sunset dep</.test(mk) && !/&#1277(49|51);/.test(mk) && /title="If you take off in 30 min \(times are your clock\) &middot; Takeoff [0-9]{2}:[0-9]{2}: sunset \(sun [+-]?\d+&deg;\)/.test(mk), mk);
  const day = { departure_airport: 'KLAX', arrival_airport: 'KLAX', flight_length: 30 };   // LAX 07:35 local Dec 11 — after sunrise, below +6°? check daylight case instead at 20:00 UTC
  Date.now = () => Date.parse('2026-12-11T20:00:00Z');
  T('daylight route: no marker', pf.sunMark(day) === '');
  Date.now = () => NOW;
  const r2 = { departure_airport: 'KJFK', arrival_airport: 'KLAX', flight_length: 330 };   // JFK 10:35 local: daylight both ends
  const list = [r2, r1];
  list.sort(pf.sunCmp);
  T('sort: the golden-hour route comes before the daylight one', list[0] === r1);
} finally { Date.now = realNow; }
T('three sorts offered: either end, Sunrise departure, Sunset arrival', /<option value="sun">Sort: Sunrise or sunset, either end/.test(html)
  && /<option value="sun-dep-sunrise">Sort: Sunrise departure/.test(html) && /<option value="sun-arr-sunset">Sort: Sunset arrival/.test(html));
T('both route lists use the sun sort', (html.match(/if\(srt\.indexOf\('sun'\)===0\)\{const d=sunCmp\(a,b,srt\);if\(d\)return d;\}/g) || []).length === 2);
{ // specific modes, at a moment when Heathrow is at sunset and LAX in the morning (sunrise ~15:00 UTC Dec 11)
  const NOW2 = Date.parse('2026-12-11T14:40:00Z'); const rn = Date.now; Date.now = () => NOW2;
  try {
    const lax = { departure_airport: 'KLAX', arrival_airport: 'KJFK', flight_length: 300 };    // LAX takeoff 15:10 UTC = sunrise
    const lhr = { departure_airport: 'EGLL', arrival_airport: 'EDDV', flight_length: 60 };     // lands after 16:10 UTC, Hanover sunset ~15:00 → night; departs 15:10 sunset-band
    const jfk = { departure_airport: 'KJFK', arrival_airport: 'EGLL', flight_length: 390 };
    const a1 = [jfk, lhr, lax].sort((a, b) => pf.sunCmp(a, b, 'sun-dep-sunrise'));
    T('"Sunrise departure" puts the KLAX sunrise takeoff first', a1[0] === lax, a1.map(r => r.departure_airport).join(','));
    const s = pf.routeSun(lhr, NOW2);
    T('"Sunset arrival" only promotes a route whose LANDING is at sunset', (() => { const a2 = [jfk, lax, lhr].sort((a, b) => pf.sunCmp(a, b, 'sun-arr-sunset'));
      const first = pf.routeSun(a2[0], NOW2); return (first.arr && first.arr.tag === 'sunset') || ![jfk, lax, lhr].some(r => { const v = pf.routeSun(r, NOW2); return v.arr && v.arr.tag === 'sunset'; }); })());
  } finally { Date.now = rn; }
}
{ const els = { 'sort-f': { value: 'sun-dep-sunrise' } };
  const note = new Function('document', '_aptLL', 'const SUN_BAND_DEG=6, SUN_PREP_MIN=30;' + X.grab('sunElev') + X.grab('sunTagAt') + 'let _sunCache=new Map(), _sunMin=-1;' + X.grab('routeSun')
    + 'const _sunGold=t=>t===\'sunrise\'||t===\'sunset\';' + X.grab('sunSortNote') + '; return sunSortNote;')({ getElementById: id => els[id] }, ic => LL[ic] || null);
  const rn = Date.now; Date.now = () => Date.parse('2026-12-11T20:00:00Z');
  try {
    T('SURFACE count line: "none would depart at sunrise … normal order shown" when nothing matches', / · none would depart at sunrise if you take off in 30 min — normal order shown$/.test(note([{ departure_airport: 'EGLL', arrival_airport: 'EDDV', flight_length: 60 }])));
    els['sort-f'].value = 'dur';
    T('no note for the other sorts', note([]) === '');
  } finally { Date.now = rn; } }
T('the count line carries the note', /\+\(regSize\?'':' — paste cookie and click Refresh Routes'\)\+sunSortNote\(rs\);/.test(html));
T('the marker rides under the weather pill in both route lists', (html.match(/\+sunMark\(r\)/g) || []).length === 2);

console.log('\n8. sidebar:');
T('the sidebar list never scrolls sideways', /\.sb-nav\{[^}]*overflow-x:hidden/.test(html));
const badge = html.slice(html.indexOf("b=document.getElementById('rbadge')") - 80, html.indexOf("b=document.getElementById('rbadge')") + 260);
const fmt = n => new Function('n', "return n>=1000?(Math.floor(n/100)/10).toFixed(1).replace(/\\.0$/,'')+'k':String(n);")(n);
T('Plan a Flight badge: 1332 → "1.3k", 2000 → "2k", 987 → "987", full count on hover', fmt(1332) === '1.3k' && fmt(2000) === '2k' && fmt(987) === '987'
  && /n>=1000\?\(Math\.floor\(n\/100\)\/10\)\.toFixed\(1\)\.replace\(\/\\\.0\$\/,''\)\+'k':String\(n\)/.test(badge) && /b\.title=n\+' routes match your filters'/.test(badge));

T('no sunrise/sunset emoji left in the dashboard, report labels or Plan a Flight marker', !/🌅|🌇|✨/.test(fs.readFileSync(path.join(ROOT, 'perf/native/sun.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'perf/native/report_combined.js'), 'utf8')) && !/&#12774[9];|&#127751;/.test(X.grab('sunMark')));

console.log('\n9. version:');
const pkg = require('../package.json');
T('6.45.0 in package.json, title bar, sidebar, footer, README', pkg.version === '6.45.0' && (html.match(/v6\.45\.0<\/div>/g) || []).length === 3
  && /^# A Better Route Planner — v6\.45\.0/.test(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')));

process.exit(T.done() ? 1 : 0);
