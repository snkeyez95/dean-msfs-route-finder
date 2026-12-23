'use strict';
// perf/native/sun.js — v6.45.0: sunrise / sunset / golden-hour / night tags for a flight's two ends.
//
// Sun height comes from the standard low-precision solar position formula (good to ~0.5°, far finer
// than the 12°-wide bands below). No internet, no library.
//
// Bands (degrees of sun above the horizon), same in the dashboard, the report and Plan a Flight:
//   above +6          → 'day'      (no tag)
//   -6 .. +6, rising  → 'sunrise'  (the morning golden hour)
//   -6 .. +6, setting → 'sunset'   (the evening golden hour)
//   below -6          → 'night'
// "Golden hour" in the filters means either sunrise or sunset.
//
// WHICH CLOCK: ABRP logs the PC clock. Dean flies with the sim on live time, so for past flights the PC
// clock is the sim clock. From v6.45.0 the capture also reads the sim's own clock (SimConnect ZULU
// TIME) and stores settings.sim_clock_offset_s; when that is more than 15 min off the PC clock, the
// sim's time is used and the tag is marked basis:'sim' (a flight flown on a custom time).
//
// index.html carries a copy of sunElevation/sunTag for Plan a Flight (the page can't require this
// file); tests/test_v6450_sun.js checks the two copies give the same answers.

const SUN_V = 1;                 // bump to make the launch backfill recompute every flight's tags
const BAND_DEG = 6;
const CUSTOM_TIME_S = 900;       // sim clock more than 15 min off the PC clock = a custom sim time
const AIRBORNE = new Set(['climb', 'cruise', 'descent']);

const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

// Sun elevation in degrees at (lat, lon) for a UTC epoch in ms.
function sunElevation(lat, lon, ms) {
  const d = ms / 86400000 + 2440587.5 - 2451545.0;            // days since J2000.0
  const g = rad((357.529 + 0.98560028 * d) % 360);              // mean anomaly
  const q = (280.459 + 0.98564736 * d) % 360;                   // mean longitude
  const L = rad(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));   // ecliptic longitude
  const e = rad(23.439 - 0.00000036 * d);                       // obliquity
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;   // hours
  const H = rad(gmst * 15 + lon) - ra;                          // hour angle
  const la = rad(lat);
  return deg(Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H)));
}

// 'sunrise' | 'sunset' | 'night' | 'day' (null when position or time is missing).
function sunTag(lat, lon, ms) {
  if (lat == null || lon == null || ms == null || !isFinite(lat) || !isFinite(lon) || !isFinite(ms)) return null;
  const e = sunElevation(lat, lon, ms);
  if (e > BAND_DEG) return 'day';
  if (e < -BAND_DEG) return 'night';
  return sunElevation(lat, lon, ms + 600000) > e ? 'sunrise' : 'sunset';
}
const isGolden = t => t === 'sunrise' || t === 'sunset';

// Takeoff + landing, in seconds from the recording start, from the 1 Hz telemetry phase column.
// Takeoff = the first airborne row; landing = the first ground row after the LAST airborne row.
// rows: [{wall_ms, phase}] (wall_ms = ms since recording start). null when the flight never flew.
function flightTimes(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  let first = -1, last = -1;
  for (let i = 0; i < rows.length; i++) {
    if (AIRBORNE.has(rows[i] && rows[i].phase)) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) return null;
  const w = i => (rows[i] && rows[i].wall_ms != null && isFinite(+rows[i].wall_ms)) ? +rows[i].wall_ms / 1000 : null;
  let landing = null;
  for (let i = last + 1; i < rows.length; i++) { if (rows[i] && rows[i].phase === 'ground') { landing = w(i); break; } }
  return { takeoffS: w(first), landingS: landing };
}

// A capture's telemetry rows can be arrays in TELEMETRY_COLUMNS order or {wall_ms, phase} objects.
function rowsFrom(telemetryRows, columns) {
  const iw = columns ? columns.indexOf('wall_ms') : 0, ip = columns ? columns.indexOf('phase') : 1;
  return (telemetryRows || []).map(r => Array.isArray(r) ? { wall_ms: r[iw], phase: r[ip] } : r);
}

// Airport positions from ABRP's airport list (Sessions\..\airport_db.json). Cached per path.
const _llCache = new Map();
function airportIndex(sessionsDir) {
  const fs = require('fs'), path = require('path');
  const p = path.join(sessionsDir, '..', 'airport_db.json');
  if (_llCache.has(p)) return _llCache.get(p);
  const m = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.airports) ? raw.airports : Object.values(raw || {}));
    for (const a of list) if (a && a.icao && a.lat != null && a.lon != null) m.set(String(a.icao).toUpperCase(), [+a.lat, +a.lon]);
  } catch (_) {}
  _llCache.set(p, m);
  return m;
}

// The flight's sun record (stored on the index entry as `sun`).
// o: {startMs, takeoffS, landingS, depLL, arrLL, simOffsetS, approx}
function flightSun(o) {
  const off = (o.simOffsetS != null && isFinite(o.simOffsetS) && Math.abs(o.simOffsetS) > CUSTOM_TIME_S) ? o.simOffsetS : 0;
  const at = s => (o.startMs != null && s != null && isFinite(s)) ? o.startMs + s * 1000 + off * 1000 : null;
  const toMs = at(o.takeoffS), ldMs = at(o.landingS);
  const end = (ll, ms) => (ll && ms != null) ? { tag: sunTag(ll[0], ll[1], ms), elev: Math.round(sunElevation(ll[0], ll[1], ms) * 10) / 10 } : null;
  const dep = end(o.depLL, toMs), arr = end(o.arrLL, ldMs);
  return {
    v: SUN_V,
    dep: dep ? dep.tag : null, dep_elev: dep ? dep.elev : null,
    arr: arr ? arr.tag : null, arr_elev: arr ? arr.elev : null,
    basis: off ? 'sim' : 'pc',
    ...(o.approx ? { approx: true } : {}),
  };
}

// Plain WORDS for each end. No sunrise/sunset pictures: at table size the two emoji are near-identical
// orange blobs told apart only by colour (Dean is red-green colourblind, 2026-12-22).
const LABEL = { sunrise: 'Sunrise', sunset: 'Sunset', night: 'Night', day: '' };
function sunText(sun) {
  if (!sun) return '';
  const parts = [];
  if (sun.dep && LABEL[sun.dep]) parts.push(LABEL[sun.dep] + ' dep');
  if (sun.arr && LABEL[sun.arr]) parts.push(LABEL[sun.arr] + ' arr');
  return parts.join(' · ');
}
function sunTitle(sun) {
  if (!sun) return '';
  const f = (w, t, e) => t ? w + ': ' + (t === 'day' ? 'daylight' : t) + (e != null ? ' (sun ' + (e >= 0 ? '+' : '') + e + '°)' : '') : '';
  return [f('Takeoff', sun.dep, sun.dep_elev), f('Landing', sun.arr, sun.arr_elev)].filter(Boolean).join(' · ')
    + (sun.basis === 'sim' ? ' · sim clock (custom time)' : ' · PC clock (live time)')
    + (sun.approx ? ' · approximate (older flight, no phase log)' : '');
}

// SimConnect clock sampler state: collects (sim UTC − PC UTC) once a second, reports the median.
class SimClock {
  constructor() { this._off = []; }
  update(zuluSec, day, month, year, nowMs) {
    if (!(year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= 31 && zuluSec >= 0 && zuluSec <= 86400)) return;
    const simMs = Date.UTC(Math.round(year), Math.round(month) - 1, Math.round(day)) + zuluSec * 1000;
    this._off.push((simMs - (nowMs != null ? nowMs : Date.now())) / 1000);
    if (this._off.length > 20000) this._off.splice(0, this._off.length - 20000);
  }
  offsetS() {
    if (!this._off.length) return null;
    const s = this._off.slice().sort((a, b) => a - b);
    return Math.round(s[Math.floor(s.length / 2)]);
  }
}

module.exports = { SUN_V, BAND_DEG, CUSTOM_TIME_S, sunElevation, sunTag, isGolden, flightTimes, rowsFrom,
  airportIndex, flightSun, sunText, sunTitle, SimClock };
