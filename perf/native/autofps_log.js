'use strict';
// perf/native/autofps_log.js — v6.11.0: parse the MSFS_AutoFPS companion app's daily debug log to
// recover the ACTUAL dynamic TLOD it applied during a flight (ABRP can't see it any other way —
// AutoFPS writes TLOD straight into sim memory). Its LODController logs a telemetry line every ~10s:
//   2026-07-12 19:50:42.795 [INF] [ LODController:UpdateVariables ] Mode:FSR3 FPS:60 Pri:TLOD
//     TLOD:125 TLODRng:125 OLOD:120 AGL:763 FPM:-785 GPU:59% VRAM:75%
// We window those lines to a flight's wall-clock span and persist them as a small derived sidecar
// (autofps_trace.json) in the session folder — captured at flight-file time so the trace survives
// AutoFPS's own log cleanup. READ-ONLY on AutoFPS's files; defensive parsing (an AutoFPS update that
// changes the line format just yields no trace — never an error). Pure + desk-testable.
const fs = require('fs'), path = require('path');

// GPU/VRAM are absent when GPU-Z isn't running — optional groups. Timestamps are LOCAL time
// (same machine + clock as the capture, so local Date parsing maps them to epoch exactly).
// m: [1]date [2]time [3]FPS [4]TLOD [5]OLOD [6]AGL [7]VRAM% [8]Dom% (busiest-core load, AutoFPS
// builds up to 0.5.7.0-test15: "Dom:73%(#0)") [9]Main% (v6.38.1: test16+ replaced Dom with
// "Load:Main 54% GPU 68% (Tot)" — the sim's MAIN-THREAD load, the better CPU-bottleneck signal).
// VRAM / Dom / Main are all optional (older builds, GPU-Z absent, format changes).
const LINE_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.\d+\s+\[\w+\]\s+\[\s*LODController:UpdateVariables\s*\].*?\bFPS:([\d.]+).*?\bTLOD:([\d.]+).*?\bOLOD:([\d.]+).*?\bAGL:(-?[\d.]+)(?:.*?\bVRAM:([\d.]+)%)?(?:.*?\bDom:([\d.]+)%)?(?:.*?\bLoad:Main\s+([\d.]+)%)?(?:.*?\bHead\s+(\d+)%\s*([A-Za-z]+))?/;
// v6.38.2 — AutoFPS 0.5.7.0-test19+ dropped "Load:Main N%" from the 10 s line above (it now reads
// "Load:Limit GPU 60%", naming only the limiter). The main-thread number moved to a PER-SECOND Log+ line:
//   ... [ LODController:OutputPerfLog ] FPS:59.8/59.1/Δ-0.2 TLOD:50/200 AGL:9 MSFS:FT 33.6 Nat 30.0 (MSFS)
//       Main 25.4 Rdr 18.5 Mnp 14.4 UI 8.3 GfxQ 29.7ms Load:Limit GPU 99% VBgt 70% Head 1% GPU GPU:99% VRAM:86%
// Main is milliseconds per NATIVE frame (Nat = native fps), so main-thread load % = Main ÷ (1000/Nat) — the
// same meaning as the old "Load:Main %". Head = headroom left before the limiting resource (GPU on Dean's
// rig) is maxed. Both fold into the 10 s samples (median main %, LOWEST headroom of the window).
// m: [1]date [2]time [3]Nat [4]Main ms [5]Head% [6]Head kind
const PERF_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.\d+\s+\[\w+\]\s+\[\s*LODController:OutputPerfLog\s*\].*?\bNat\s+([\d.]+).*?\bMain\s+([\d.]+)(?:.*?\bHead\s+(\d+)%\s*([A-Za-z]+))?/;

function defaultLogDir() {
  if (process.env.ABRP_AUTOFPS_LOG_DIR) return process.env.ABRP_AUTOFPS_LOG_DIR;
  return process.env.APPDATA ? path.join(process.env.APPDATA, 'MSFS_AutoFPS', 'log') : null;
}

// Daily log files covering [t0, t1] epoch-seconds (LOCAL dates; a flight crossing midnight spans two).
// v6.35.2: AutoFPS writes a DAILY log (MSFS_AutoFPS20261124.log) — but with "Log+" turned on it switches
// mid-session to ONE FILE PER SESSION (MSFS_AutoFPS_20261124_094146.log). Dean's EGKK-LFBD flight had no
// TLOD line because only the daily name was looked for. Return both kinds for a date, oldest first.
function _ymd(d) { return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); }
function logsForDate(logDir, d) {
  const ymd = _ymd(d), out = [];
  let names = [];
  try { names = fs.readdirSync(logDir); } catch (_) { return out; }
  for (const n of names) {
    if (n === 'MSFS_AutoFPS' + ymd + '.log' || new RegExp('^MSFS_AutoFPS_' + ymd + '_\\d{6}\\.log$').test(n)) {
      const p = path.join(logDir, n);
      try { out.push({ p, m: fs.statSync(p).mtimeMs }); } catch (_) {}
    }
  }
  return out.sort((a, b) => a.m - b.m).map(x => x.p);
}

function findLogs(logDir, t0, t1) {
  if (!logDir) return [];
  const out = [], seen = new Set();
  for (let t = t0; t <= t1 + 86400; t += 86400) {
    const d = new Date(Math.min(t, t1) * 1000);
    const key = _ymd(d);
    if (!seen.has(key)) { seen.add(key); for (const p of logsForDate(logDir, d)) out.push(p); }
    if (t >= t1) break;
  }
  return out;
}

// Parse UpdateVariables lines from raw log text, keeping samples inside [t0-5, t1+5] epoch-seconds.
// Returns [{t, tlod, olod, agl, vram}] (t = epoch seconds; vram = % or null). Non-matching lines skip.
function parseTrace(text, t0, t1) {
  const out = [], perf = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = LINE_RE.exec(line);
    if (!m) {
      const p = PERF_RE.exec(line);
      if (p) {
        const t = new Date(p[1] + 'T' + p[2]).getTime() / 1000, nat = parseFloat(p[3]), main = parseFloat(p[4]);
        if (isFinite(t) && t >= t0 - 15 && t <= t1 + 5)
          perf.push({ t, main: nat > 0 && main >= 0 ? Math.min(100, main * nat / 10) : null,
            head: p[5] != null ? parseInt(p[5], 10) : null, headKind: p[6] || null });
      }
      continue;
    }
    const t = new Date(m[1] + 'T' + m[2]).getTime() / 1000;   // local-time parse (same machine/clock)
    if (!isFinite(t) || t < t0 - 5 || t > t1 + 5) continue;
    out.push({ t, tlod: Math.round(parseFloat(m[4])), olod: Math.round(parseFloat(m[5])),
      agl: Math.round(parseFloat(m[6])), vram: m[7] != null ? Math.round(parseFloat(m[7])) : null,
      // the CPU line: main-thread load on new builds, busiest core on older ones (cpuKind says which)
      dom: m[9] != null ? Math.round(parseFloat(m[9])) : m[8] != null ? Math.round(parseFloat(m[8])) : null,
      cpuKind: m[9] != null ? 'main' : m[8] != null ? 'dom' : null,
      head: m[10] != null ? parseInt(m[10], 10) : null, headKind: m[11] || null });
  }
  // v6.38.2: fold the per-second lines into each 10 s sample — the window since the previous sample.
  if (perf.length && out.length) {
    out.sort((x, y) => x.t - y.t); perf.sort((x, y) => x.t - y.t);
    let j = 0;
    for (let i = 0; i < out.length; i++) {
      const lo = i ? out[i - 1].t : out[i].t - 10.5, hi = out[i].t;
      while (j < perf.length && perf[j].t <= lo) j++;
      const win = []; for (let k = j; k < perf.length && perf[k].t <= hi; k++) win.push(perf[k]);
      if (!win.length) continue;
      const mains = win.map(w => w.main).filter(v => v != null).sort((x, y) => x - y);
      if (mains.length) { out[i].dom = Math.round(mains[mains.length >> 1]); out[i].cpuKind = 'main'; }
      const heads = win.filter(w => w.head != null);
      if (heads.length) { const low = heads.reduce((x, y) => (y.head < x.head ? y : x)); out[i].head = low.head; out[i].headKind = low.headKind; }
    }
  }
  return out;
}

// Effective-TLOD stats over a flight's samples. pct_at_cap = share of samples within 2 of the trace
// max — "how much of the flight did AutoFPS park at its ceiling" (the envelope-recommendation input).
function traceStats(samples) {
  if (!samples || !samples.length) return null;
  const t = samples.map(s => s.tlod).sort((a, b) => a - b), n = t.length;
  const q = p => t[Math.min(n - 1, Math.floor(p * n))];
  const mx = t[n - 1];
  let atCap = 0; for (const v of t) if (v >= mx - 2) atCap++;
  return { tlod_med: q(0.5), tlod_p10: q(0.1), tlod_p90: q(0.9), tlod_min: t[0], tlod_max: mx,
    pct_at_cap: Math.round(atCap / n * 100), n };
}

// Build a flight's trace from the daily logs: window [t0, t1] (epoch s). Returns
// {samples, stats} or null (no logs / nothing parsed — never throws).
function buildTrace(logDir, t0, t1) {
  try {
    const files = findLogs(logDir || defaultLogDir(), t0, t1);
    let samples = [];
    for (const f of files) {
      try { samples = samples.concat(parseTrace(fs.readFileSync(f, 'utf8'), t0, t1)); } catch (_) {}
    }
    samples.sort((a, b) => a.t - b.t);
    samples = samples.filter((x, i) => i === 0 || x.t !== samples[i - 1].t);   // daily + session file never double-count
    if (!samples.length) return null;
    return { samples, stats: traceStats(samples) };
  } catch (_) { return null; }
}

// Write the derived sidecar into a session folder. anchorEpoch = the flight's wall anchor
// (recordingWallStart when known; summary timestamp for backfill) — sample times are stored RELATIVE
// to it (t_rel_s) so chart consumers never re-derive the alignment. Returns true if written.
function writeSidecar(sessionDir, anchorEpoch, t0, t1, logDir) {
  const tr = buildTrace(logDir, t0, t1);
  if (!tr) return false;
  // v2: sample tuple gains a 6th field — the CPU-bottleneck line (busiest-core %). Chart consumers read
  // [0..4] as before. v3 (v6.38.1): [5] is main-thread load on AutoFPS test16+ builds; cpu_src says
  // which ('main' | 'dom' | null) so the chart can name the line correctly.
  const kinds = new Set(tr.samples.map(s => s.cpuKind).filter(Boolean));
  // v4 (v6.38.2): 7th field = AutoFPS headroom % (lowest in the 10 s window); head_src names what it's
  // measured against ('GPU' on Dean's rig, 'CPU' when a CPU thread is the limit).
  const hk = {}; for (const s of tr.samples) if (s.headKind) hk[s.headKind] = (hk[s.headKind] || 0) + 1;
  const payload = { v: 4, recording_wall_start: Math.round(anchorEpoch * 1000) / 1000,
    cpu_src: kinds.has('main') ? 'main' : kinds.has('dom') ? 'dom' : null,
    head_src: Object.keys(hk).sort((x, y) => hk[y] - hk[x])[0] || null,
    samples: tr.samples.map(s => [Math.round((s.t - anchorEpoch) * 10) / 10, s.tlod, s.olod, s.agl, s.vram, s.dom, s.head == null ? null : s.head]),
    stats: tr.stats };
  try { fs.writeFileSync(path.join(sessionDir, 'autofps_trace.json'), JSON.stringify(payload)); return true; }
  catch (_) { return false; }
}

// Read a session's sidecar (null when absent/unreadable).
function readSidecar(sessionDir) {
  try { return JSON.parse(fs.readFileSync(path.join(sessionDir, 'autofps_trace.json'), 'utf8')); }
  catch (_) { return null; }
}

// v6.12.0 (live overlay perf strip): CURRENT TLOD — tail today's daily log, reverse-scan for the
// newest UpdateVariables line (falls back to yesterday's file right after midnight rotation).
// Returns {tlod, ageS} when the newest sample is fresher than maxAgeS, else null. Read-only on
// AutoFPS's files.
//
// v6.12.9 — WINDOW SIZE (Dean 2026-07-16: "TLOD was sometimes present and sometimes not"). The
// window was 4 KB, chosen without measuring against a real Debug-level log. AutoFPS's own logLevel
// defaults to Debug and test18/19 added expanded LogPlus diagnostics, so on Dean's actual log the
// MEDIAN gap between two UpdateVariables lines is ~4.7 KB — bigger than the window itself. Measured
// on his 9 MB 2026-07-16 log, polling just before each next TLOD line: 4 KB found one only 12.6% of
// the time, 64 KB → 98.6%, 128 KB → 100%. Hence 128 KB. A re-read of the same tail every 5s is
// served by the OS page cache, and only runs while a capture is recording.
// Staleness (not window size) is what decides "AutoFPS isn't flying" — the window only has to be
// big enough to FIND the last line; maxAgeS then judges whether it's still current.
const TAIL_BYTES = 131072;
function tailLatest(logDir, maxAgeS) {
  try {
    const dir = logDir || defaultLogDir();
    if (!dir) return null;
    const now = Date.now() / 1000;
    const cand = [];                                            // today, then yesterday (midnight edge); newest-written file first
    for (const t of [now, now - 86400]) cand.push(...logsForDate(dir, new Date(t * 1000)).reverse());
    for (const p of cand) {
      let st; try { st = fs.statSync(p); } catch (_) { continue; }
      let text;
      try {
        const fd = fs.openSync(p, 'r');
        try {
          const len = Math.min(st.size, TAIL_BYTES);
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, st.size - len);
          text = buf.toString('utf8');
        } finally { fs.closeSync(fd); }
      } catch (_) { continue; }
      const lines = text.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        const m = LINE_RE.exec(lines[i]);
        if (!m) continue;
        const ts = new Date(m[1] + 'T' + m[2]).getTime() / 1000;
        if (!isFinite(ts)) continue;
        const age = now - ts;
        if (age > (maxAgeS || 60)) return null;                 // newest sample is stale → AutoFPS idle
        return { tlod: Math.round(parseFloat(m[4])), ageS: Math.round(age) };
      }
    }
    return null;
  } catch (_) { return null; }
}

// v6.38.1 — the user's VRAM+ limits from MSFS2024_AutoFPS.config: Hold (TLOD stops rising), Reduce (TLOD
// drops), Recovery (settings come back), as percentages, plus whether VRAM+ is on. ABRP's "video memory
// line" follows Hold, so changing it in AutoFPS moves ABRP's line too. null when the config can't be read.
function readVramLimits(cfgPath) {
  try {
    const p = cfgPath || process.env.ABRP_AUTOFPS_CFG ||
      (process.env.APPDATA ? path.join(process.env.APPDATA, 'MSFS_AutoFPS', 'MSFS2024_AutoFPS.config') : null);
    if (!p || !fs.existsSync(p)) return null;
    const xml = fs.readFileSync(p, 'utf8'), kv = {};
    const re = /<add\s+key="([^"]+)"\s+value="([^"]*)"/g; let m;
    while ((m = re.exec(xml)) !== null) kv[m[1]] = m[2];
    const num = k => { const v = parseFloat(kv[k]); return Number.isFinite(v) ? v : null; };
    const hold = num('VRAMOverflowHoldTLOD');
    if (hold == null || hold < 50 || hold > 102) return null;           // AutoFPS's own allowed range
    return { enabled: String(kv.VRAMPlusEnabled).toLowerCase() !== 'false', hold,
      reduce: num('VRAMOverflowReduceTLOD'), recovery: num('VRAMOverflowSettingsRecovery') };
  } catch (_) { return null; }
}

module.exports = { defaultLogDir, findLogs, logsForDate, parseTrace, traceStats, buildTrace, writeSidecar, readSidecar, tailLatest, readVramLimits, LINE_RE, PERF_RE };
