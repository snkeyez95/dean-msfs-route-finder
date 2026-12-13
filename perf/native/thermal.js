'use strict';
// perf/native/thermal.js — v6.39.0 (Dean 2026-12-04): GPU temperature + throttle reasons and the
// effective CPU clock, logged once a second in telemetry.csv (gpu_temp_c, gpu_throttle, cpu_mhz).
//
// Why these and not "CPU temperature": heat only costs frames when a chip slows itself down. The GPU
// reports that directly (nvidia-smi clocks_throttle_reasons). The CPU doesn't expose a reliable
// temperature to Windows without an extra hardware-monitor app, but its effective clock is a stock
// counter — a clock that sags mid-flight IS the symptom that matters.
//
// PURE: summarize() takes the telemetry rows; debriefLines() takes the summary. No I/O.

// nvidia-smi clocks_throttle_reasons bits (NVML nvmlClocksThrottleReasons*)
const TR = {
  GPU_IDLE: 0x1,            // nothing to do — not a slowdown
  APP_CLOCKS: 0x2,          // application clock setting
  SW_POWER_CAP: 0x4,        // holding clocks to stay in the power limit (routine under heavy load)
  HW_SLOWDOWN: 0x8,         // hardware slowdown (heat or power brake)
  SYNC_BOOST: 0x10,
  SW_THERMAL: 0x20,         // driver slowing the card for heat
  HW_THERMAL: 0x40,         // hardware slowing the card for heat
  HW_POWER_BRAKE: 0x80,     // external power brake (PSU signal)
  DISPLAY_CLOCKS: 0x100,
};
const HEAT_MASK = TR.SW_THERMAL | TR.HW_THERMAL | TR.HW_SLOWDOWN | TR.HW_POWER_BRAKE;

const CPU_SAG_FRAC = 0.85;     // a loaded second below 85% of the flight's loaded median clock = "sagging"
const SAG_MIN_LOAD_PCT = 15;   // system CPU load needed for a second to count toward sag
const HEAT_DEBRIEF_S = 10;     // heat-limited seconds before the debrief raises it
const SAG_DEBRIEF_S = 30;      // CPU sag seconds before the debrief raises it
// v6.39.1: no desktop CPU runs above ~6.5 GHz. A Windows perf-counter glitch once logged a whole flight
// at ~10x the real clock (KPHX-KLAS 2026-12-12: "46.42 GHz"). Anything above this is a bad reading → blank.
const CPU_MHZ_MAX = 7000;
const cpuMhzOk = c => c != null && c > 0 && c <= CPU_MHZ_MAX;

function _num(v) { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function _median(a) { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }
function _pct(a, p) { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))] : null; }

// rows: telemetry rows (arrays in `columns` order, or objects keyed by column name).
// Returns null when none of the three columns has any data (older flights / no NVIDIA card).
function summarize(rows, columns) {
  const ix = k => columns.indexOf(k);
  const iT = ix('gpu_temp_c'), iR = ix('gpu_throttle'), iC = ix('cpu_mhz');
  const get = (r, i, k) => Array.isArray(r) ? (i >= 0 ? r[i] : null) : r[k];
  const iL = ix('sys_cpu_pct');
  const temps = [], clocks = [], busyClocks = []; let power = 0, heat = 0, thr = 0;
  for (const r of rows || []) {
    const t = _num(get(r, iT, 'gpu_temp_c')); if (t != null && t > 0) temps.push(t);
    const c = _num(get(r, iC, 'cpu_mhz'));
    if (cpuMhzOk(c)) {
      clocks.push(c);
      // a CPU idling down while lightly loaded (loading screen, pause) is power saving, not throttling —
      // only seconds with real load count toward "sag"
      const l = _num(get(r, iL, 'sys_cpu_pct')); if (l != null && l >= SAG_MIN_LOAD_PCT) busyClocks.push(c);
    }
    const m = _num(get(r, iR, 'gpu_throttle'));
    if (m != null) { thr++; if (m & TR.SW_POWER_CAP) power++; if (m & HEAT_MASK) heat++; }
  }
  if (!temps.length && !clocks.length && !thr) return null;
  const out = { samples: Math.max(temps.length, clocks.length, thr) };
  if (temps.length) {
    out.gpu_temp_max = Math.max(...temps);
    out.gpu_temp_avg = Math.round(temps.reduce((a, b) => a + b, 0) / temps.length);
  }
  if (thr) { out.gpu_power_limited_s = power; out.gpu_heat_limited_s = heat; }
  if (clocks.length) {
    // typical/lowest are judged on loaded seconds (idle downclocking isn't the story); fall back to all
    const ref = busyClocks.length ? busyClocks : clocks;
    const bmed = _median(ref);
    out.cpu_mhz_med = Math.round(bmed);
    out.cpu_mhz_p05 = Math.round(_pct(ref, 5));
    out.cpu_mhz_min = Math.min(...clocks);
    out.cpu_mhz_max = Math.max(...clocks);
    out.cpu_sag_s = busyClocks.filter(c => c < bmed * CPU_SAG_FRAC).length;
  }
  return out;
}

const _ghz = mhz => (mhz / 1000).toFixed(2) + ' GHz';
const _dur = s => s >= 90 ? Math.round(s / 60) + ' min' : s + ' s';

// Always one plain info line when data exists (Dean asked to see it), plus a 'bad' line only when a
// chip actually slowed itself down long enough to matter.
function debriefLines(t) {
  if (!t) return [];
  const out = [];
  const parts = [];
  if (t.gpu_temp_max != null) parts.push('graphics card peaked ' + t.gpu_temp_max + '°C (avg ' + t.gpu_temp_avg + ')');
  if (cpuMhzOk(t.cpu_mhz_med)) parts.push('processor ran ' + _ghz(t.cpu_mhz_med) + ' typical, lowest ' + _ghz(t.cpu_mhz_p05));
  if (parts.length) out.push({ text: 'Temps & clocks: ' + parts.join(' · ') + '.', tone: 'dim' });
  if (t.gpu_heat_limited_s >= HEAT_DEBRIEF_S) {
    out.push({ text: 'The graphics card slowed itself for heat for ' + _dur(t.gpu_heat_limited_s) +
      ' — check case airflow / fan curve.', tone: 'bad' });
  }
  if (t.cpu_sag_s >= SAG_DEBRIEF_S && cpuMhzOk(t.cpu_mhz_med)) {
    out.push({ text: 'The processor ran below 85% of its normal clock for ' + _dur(t.cpu_sag_s) +
      ' — heat or power limits; worth checking against the stutter timeline.', tone: 'bad' });
  }
  return out;
}

module.exports = { summarize, debriefLines, CPU_MHZ_MAX, cpuMhzOk, TR, HEAT_MASK, CPU_SAG_FRAC, HEAT_DEBRIEF_S, SAG_DEBRIEF_S };
