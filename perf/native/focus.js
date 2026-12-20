'use strict';
// perf/native/focus.js — v6.38.0 "which window was in front?" + freezes (Dean 2026-12-01).
//
// Two findings drove this:
//   1. A frame that takes seconds is either a REAL freeze (you were looking at the sim) or time spent in
//      another app (Navigraph, a browser). PresentMon can't tell them apart, so the capture now asks
//      Windows once a second which window is in front (telemetry.csv column fg_proc).
//   2. The frame reader has always DROPPED any frame of 1 s or more as "invalid" (MAX_VALID_MS, inherited
//      from the Python engine). So freezes — the worst hitches of all — were invisible in every number.
//      This module reads them straight from the raw frametimes.csv, with their real timestamps.
//
// Rules (felt-stutter meaning unchanged, so history stays comparable):
//   felt stutter  = a 100 ms – 1 s frame while the SIM was in front (another app in front → not counted)
//   freeze        = a frame of 1 s or more while the sim was in front (reported separately)
//   away          = time with another app in front, and the long frames that happened then
// Flights without fg_proc (everything before v6.38.0) are left exactly as they were.
//
// Cost: ONE long-lived PowerShell 5.1 helper per capture (never one process per second), below-normal
// priority, ~1 Windows call per second. Measured on Dean's PC 2026-12-01: 0.08% of one CPU core, 82 MB RAM.
const fs = require('fs');
const { spawn } = require('child_process');

const SIM_RE = /^FlightSimulator(2024)?$/i;          // MSFS 2024 (and 2020) process names, no ".exe"
const FREEZE_MS = 1000;                               // = stats.js MAX_VALID_MS: the frames the stats never see
const FELT_MS = 100;                                  // = stats.js PERCEPTIBLE_FRAMETIME_MS
const isSim = name => SIM_RE.test(String(name || '').replace(/\.exe$/i, ''));

// PowerShell 5.1: print the foreground window's process name once a second. Names cached by PID. A write
// to a closed pipe throws ($ErrorActionPreference='Stop') and ends the loop; the parent check is a backstop.
function helperScript(parentPid) {
  return [
    "$ErrorActionPreference='Stop'",
    "try { (Get-Process -Id $PID).PriorityClass='BelowNormal' } catch {}",
    "Add-Type -Namespace AbrpFg -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);'",
    '$names=@{}; $n=0',
    'while ($true) {',
    '  $h=[AbrpFg.W]::GetForegroundWindow(); $p=[uint32]0; [void][AbrpFg.W]::GetWindowThreadProcessId($h,[ref]$p)',
    "  if (-not $names.ContainsKey($p)) { try { $names[$p]=(Get-Process -Id $p -ErrorAction Stop).ProcessName } catch { $names[$p]='' } }",
    '  [Console]::Out.WriteLine($names[$p]); [Console]::Out.Flush()',
    '  $n++; if ($n % 10 -eq 0) { if (-not (Get-Process -Id ' + Number(parentPid) + ' -ErrorAction SilentlyContinue)) { break } }',
    '  Start-Sleep -Milliseconds 1000',
    '}',
  ].join('\n');
}

class FocusSampler {
  constructor() { this._latest = ''; this._proc = null; this._buf = ''; this.lines = 0; }
  start() {
    if (this._proc) return this;
    try {
      this._proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', helperScript(process.pid)],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      this._proc.stdout.setEncoding('utf8');
      this._proc.stdout.on('data', d => {
        this._buf += d;
        let i; while ((i = this._buf.indexOf('\n')) >= 0) {
          const line = this._buf.slice(0, i).replace(/\r$/, '').trim(); this._buf = this._buf.slice(i + 1);
          this._latest = line; this.lines++;
        }
      });
      this._proc.on('error', () => { this._proc = null; });
      this._proc.on('exit', () => { this._proc = null; });
    } catch (_) { this._proc = null; }
    return this;
  }
  latest() { return this._latest; }                 // '' until the first answer (or if the helper failed)
  pid() { return this._proc ? this._proc.pid : null; }
  stop() { try { if (this._proc) this._proc.kill(); } catch (_) {} this._proc = null; }
}

// Every frame over 100 ms from the RAW PresentMon CSV (no 1 s cap), timed in seconds since the first
// frame — the same recording-relative basis telemetry wall_ms and the end-trim anchors use.
// → { frames: [{ t, ms }], endS } or null.
function readLongFrames(csvPath) {
  let text; try { text = require('./report_charts.js').readRawCsv(csvPath); } catch (_) { return null; }   // v6.43.0: .gz too
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const lines = text.split(/\r?\n/); if (lines.length < 2) return null;
  const h = lines[0].split(','), iT = h.indexOf('TimeInMs'), iF = h.indexOf('MsBetweenPresents');
  if (iT < 0 || iF < 0) return null;
  let t0 = null, last = 0; const frames = [];
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]; if (!l) continue;
    const c = l.split(','); const tm = Number(c[iT]), ms = Number(c[iF]);
    if (!Number.isFinite(tm) || !Number.isFinite(ms) || ms <= 0) continue;
    if (t0 == null) t0 = tm;
    const tEnd = (tm - t0) / 1000; last = tEnd;
    if (ms > FELT_MS) frames.push({ t: tEnd - ms / 1000, ms });      // t = when the frame STARTED
  }
  return { frames, endS: last };
}

// Split one flight's long frames by whether the sim was in front.
//   long   — readLongFrames() result
//   tel    — readTelemetry() rows ({ wall_ms, fg_proc })
//   fromS / toS — the kept window in recording seconds (after the head trim, before the end trim)
// Returns null when the flight has no fg_proc data (every flight before v6.38.0) → callers change nothing.
function focusAnalysis(long, tel, fromS, toS) {
  const rows = (tel || []).filter(r => r && r.wall_ms != null && r.fg_proc != null && String(r.fg_proc).trim() !== '');
  if (!rows.length || !long) return null;
  const away = new Map();                             // whole second → true (another app in front) / false (sim)
  for (const r of rows) away.set(Math.round(r.wall_ms / 1000), !isSim(r.fg_proc));
  const inWin = s => s >= fromS && s <= toS;
  let feltFocus = 0, feltAway = 0, awayLong = 0;
  const freezes = [];
  for (const f of long.frames) {
    if (!inWin(f.t)) continue;
    const s0 = f.t, s1 = f.t + f.ms / 1000;
    let isAway = false, seen = false;                 // away if any sampled second the frame touches had another app in front
    for (let s = Math.floor(s0 - 0.5); s <= Math.ceil(s1 + 0.5); s++) {
      if (!away.has(s)) continue; seen = true; if (away.get(s)) { isAway = true; break; }
    }
    if (f.ms < FREEZE_MS) { if (isAway) feltAway++; else feltFocus++; }
    else if (isAway) awayLong++;
    else if (seen) freezes.push({ at_s: Math.round(s0 - fromS), ms: Math.round(f.ms) });
  }
  let awayS = 0; const apps = {};
  for (const r of rows) {
    const s = r.wall_ms / 1000; if (!inWin(s) || isSim(r.fg_proc)) continue;
    awayS++; apps[r.fg_proc] = (apps[r.fg_proc] || 0) + 1;
  }
  return { perceptible_focus: feltFocus, perceptible_away: feltAway, away_long: awayLong, away_s: awayS,
    away_apps: Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => ({ name: n, s: c })),
    freezes, samples: rows.length };
}

// One call for both the capture (engine.js) and the correction pass (backfill_phases.js), so they can't
// disagree: kept window = [headS, raw end − tail trim].
function focusForFlight(rawCsvPath, tel, headS, tailTrimS) {
  if (!(tel || []).some(r => r && r.fg_proc && String(r.fg_proc).trim() !== '')) return null;   // cheap exit for old flights
  const long = readLongFrames(rawCsvPath); if (!long) return null;
  return focusAnalysis(long, tel, headS || 0, long.endS - (tailTrimS || 0));
}

// Debrief lines (plain words). A real freeze is the important one; the away note explains the count.
function debriefLines(f) {
  if (!f) return [];
  const out = [], mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  if (f.freezes.length) {
    const at = f.freezes.slice(0, 6).map(x => mmss(x.at_s) + ' (' + (x.ms / 1000).toFixed(1) + ' s)').join(', ');
    out.push({ text: '⚠ The sim froze for over a second ' + f.freezes.length + ' time' + (f.freezes.length === 1 ? '' : 's') + ' while it was in front: ' + at + (f.freezes.length > 6 ? ', …' : '') + '.', tone: 'bad' });
  }
  if (f.away_s >= 10) {
    const apps = f.away_apps.map(a => a.name).join(', ');
    const n = f.perceptible_away + f.away_long;
    out.push({ text: 'You were in another app for ' + (f.away_s >= 120 ? Math.round(f.away_s / 60) + ' min' : f.away_s + ' s') + (apps ? ' (' + apps + ')' : '') + '.' +
      (n ? ' ' + n + ' long frame' + (n === 1 ? '' : 's') + ' from that time ' + (n === 1 ? "isn't" : "aren't") + ' counted against the sim.' : ''), tone: 'dim' });
  }
  return out;
}

module.exports = { FocusSampler, readLongFrames, focusAnalysis, focusForFlight, debriefLines, isSim, helperScript, FREEZE_MS, FELT_MS };
