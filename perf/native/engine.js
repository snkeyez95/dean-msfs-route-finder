'use strict';
// perf/native/engine.js — the offline engine orchestrator. PORT of msfs_perf_logger.py file_session
// (+ its stats-dict assembly) + update_index + write_sessions_nav + _write_telemetry_csv.
//
// Given a captured flight's data (raw frametimes CSV + settings + VRAM summary + telemetry + the live
// phase_log), it writes the full Sessions/ artifact set exactly as the Python engine does:
//   frametimes.csv (copy) · telemetry.csv · summary.json · report.html · index.json · index.csv ·
//   sessions_nav.js · combined_report.html
// The capture front-half (8b) produces the inputs; this is the back-half that files them. Sub-writers
// (stats, phases, report, combined, index rows) are already byte-proven individually.
const fs = require('fs'), path = require('path');
const { computeStats } = require('./stats.js');
const { trimHead, trimTail, trimTeardownTail, trimAtElapsed, lastMovementEndS, splitFrametimesByPhase, computePhaseStats, computePhaseVram } = require('./phases.js');
const { readChronological, readTelemetry } = require('./report_charts.js');
const { buildReport } = require('./report_html.js');
const { buildCombinedReport } = require('./report_combined.js');
const { buildSessionsNavJs, INDEX_CSV_FIELDS } = require('./index_writer.js');
const { writeSidecar: writeAutofpsSidecar } = require('./autofps_log.js');
const { detectPeriodicStutter } = require('./periodicity.js');
const { focusForFlight } = require('./focus.js');

const HEAD_TRIM_S = 5;
// vatsim_traffic (v6.11.0) = VATSIM pilots within 40nm of own ship (vPilot's default injection
// radius), sampled 1 Hz on online flights; blank offline. MUST stay in lockstep with the row-push
// order in capture.js (the CSV writer is positional).
// udp_total / udp_top (v6.25.0) = UDP endpoints in use + biggest holder ("name:count"), sampled every
// 15s (udp_ports.js) — the port-exhaustion watch; blank until the first sample lands.
// fg_proc (v6.38.0) = process name of the window in front (focus.js) — tells a real freeze from time
// spent in another app. Blank on flights before v6.38.0 and if the helper couldn't start.
// gpu_temp_c / gpu_throttle / cpu_mhz (v6.39.0) = GPU core °C, nvidia-smi throttle-reason bitmask (hex),
// and effective CPU clock (MHz) — thermal.js summarizes them. Blank before v6.39.0 / when unavailable.
const TELEMETRY_COLUMNS = ['wall_ms', 'phase', 'alt_ft', 'vram_mb', 'sys_ram_pct', 'sys_cpu_pct', 'top_proc', 'top_proc_cpu', 'gspeed_kt', 'vatsim_traffic', 'udp_total', 'udp_top', 'fg_proc', 'gpu_temp_c', 'gpu_throttle', 'cpu_mhz'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = n => String(n).padStart(2, '0');

const dateDir     = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const timeStr     = d => p2(d.getHours()) + p2(d.getMinutes());
const isoSeconds  = d => dateDir(d) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
const displayStr  = d => MON[d.getMonth()] + ' ' + p2(d.getDate()) + ' ' + d.getFullYear() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());

// Assemble the full `smoothness` dict: compute_stats + trim markers + phases (Python's capture glue).
function computeSmoothness(ftTrimmed, cpuTrimmed, gpuTrimmed, stopTrimS, phaseLog, recordingWallStart) {
  const stats = computeStats(ftTrimmed, cpuTrimmed, gpuTrimmed);
  stats.start_trim_s = HEAD_TRIM_S;
  stats.stop_trim_s = Math.round((stopTrimS || 0) * 10) / 10;   // round(trim_s, 1)
  const buckets = splitFrametimesByPhase(ftTrimmed, phaseLog || [], recordingWallStart || 0);
  if (Object.keys(buckets).length) {
    const phases = computePhaseStats(buckets, ftTrimmed.length);
    if (Object.keys(phases).length) stats.phases = phases;
  }
  return stats;
}

// CSV field escaping matching Python csv.writer (quote only when needed; double embedded quotes).
function csvCell(v) {
  const s = (v === null || v === undefined) ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvRow(vals) { return vals.map(csvCell).join(',') + '\r\n'; }   // csv.writer default CRLF

function writeTelemetryCsv(sessionDir, rows) {
  if (!rows || !rows.length) return;
  let out = csvRow(TELEMETRY_COLUMNS);
  for (const r of rows) out += csvRow(Array.isArray(r) ? r : TELEMETRY_COLUMNS.map(c => r[c]));
  fs.writeFileSync(path.join(sessionDir, 'telemetry.csv'), out);
}

function readIndex(sessionsDir) {
  const p = path.join(sessionsDir, 'index.json');
  if (fs.existsSync(p)) {
    try { const d = JSON.parse(fs.readFileSync(p, 'utf8')); if (!d.sessions) d.sessions = []; return d; }
    catch (_) { /* fall through to fresh */ }
  }
  return { version: '1.0', sessions: [] };
}

// PORT of update_index + write_sessions_nav: append entry, write index.json (indent 2), nav, and csv.
function updateIndex(sessionsDir, entry, now) {
  fs.mkdirSync(sessionsDir, { recursive: true });
  const data = readIndex(sessionsDir);
  data.sessions.push(entry);
  data.last_updated = isoSeconds(now || new Date());
  fs.writeFileSync(path.join(sessionsDir, 'index.json'), JSON.stringify(data, null, 2));

  fs.writeFileSync(path.join(sessionsDir, 'sessions_nav.js'), buildSessionsNavJs(data.sessions));

  const csvPath = path.join(sessionsDir, 'index.csv');
  const header = INDEX_CSV_FIELDS;
  const existingHeader = fs.existsSync(csvPath)
    ? (fs.readFileSync(csvPath, 'utf8').split(/\r?\n/)[0] || '').split(',') : null;
  if (existingHeader && existingHeader.join(',') !== header.join(',')) {   // header drift -> rewrite all
    let out = csvRow(header);
    for (const s of data.sessions) out += csvRow(header.map(k => (k in s) ? s[k] : ''));
    fs.writeFileSync(csvPath, out);
  } else if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, csvRow(header) + csvRow(header.map(k => (k in entry) ? entry[k] : '')));
  } else {
    fs.appendFileSync(csvPath, csvRow(header.map(k => (k in entry) ? entry[k] : '')));
  }
}

// File a captured flight. opts: {rawCsvPath, settings, vram, startedAt(Date), telemetryRows, phaseLog,
// recordingWallStart, stopTrimS, driverVersion, simVersion, sessionsDir}. Returns the session dir.
function fileSession(opts) {
  const { rawCsvPath, settings, vram, startedAt, telemetryRows, phaseLog, recordingWallStart,
    stopTrimS, brakeAnchorS, driverVersion, simVersion, sessionsDir, manual, landing, udpSamples } = opts;
  // v6.22.0: landing performance rides on settings (same flow as vatsim_traffic_*) → summary.settings.landing
  // + the report/debrief (which receive settings) + the index entry below. Absent on flights with no touchdown.
  if (landing) settings.landing = landing;
  // v6.25.0: network-port watch — baseline/peak from the 15s samples + any Tcpip 4266 ("all UDP ports
  // in use") logged during the recording, queried once here so a burst between samples still counts.
  try {
    const udpPorts = require('./udp_ports.js');
    const ev = recordingWallStart ? udpPorts.exhaustionEvents(recordingWallStart, Date.now() / 1000) : [];
    const u = udpPorts.summarize(udpSamples, ev, recordingWallStart);
    if (u) settings.udp = u;
  } catch (_) {}
  // v6.39.0: GPU temperature / throttle + CPU clock summary → summary.settings.thermal (+ debrief line)
  try {
    const th = require('./thermal.js').summarize(telemetryRows, TELEMETRY_COLUMNS);
    if (th) settings.thermal = th;
  } catch (_) {}
  const now = startedAt || new Date();
  const tlodStr = settings.tlod != null ? 'TLOD' + settings.tlod : 'TLODna';
  const olodStr = settings.olod != null ? 'OLOD' + settings.olod : 'OLODna';
  const folderName = timeStr(now) + '_' + tlodStr + '_' + olodStr;
  const sessionId = dateDir(now) + '_' + timeStr(now);
  const sessionDir = path.join(sessionsDir, dateDir(now), folderName);
  fs.mkdirSync(sessionDir, { recursive: true });

  // 1. raw frametimes copy
  try { fs.copyFileSync(rawCsvPath, path.join(sessionDir, 'frametimes.csv')); } catch (_) {}

  // 1b. telemetry sidecar (before the report, so the altitude overlay picks it up)
  writeTelemetryCsv(sessionDir, telemetryRows);
  let tel = null; try { tel = readTelemetry(sessionDir); } catch (_) {}

  // stats from trimmed frames
  let { ft, cpu, gpu } = readChronological(rawCsvPath);
  [ft, cpu, gpu] = trimHead(ft, cpu, gpu, HEAD_TRIM_S);
  // End-trim anchor, most-authoritative first (each is elapsed seconds since recordingWallStart, the
  // raw/untrimmed basis; subtract HEAD_TRIM_S to land in the already-head-trimmed array's basis):
  //   1) BRAKE (v6.6.1) — parking brake set-and-held: the explicit "I've parked" ground truth.
  //   2) MOVEMENT (v6.9.5) — the last moment the aircraft was actually moving (from persisted ground
  //      speed): keeps all taxi-to-gate, drops the parked/shutdown tail, inherently ATC-hold-proof
  //      (only the FINAL stop counts), and works when the aircraft doesn't drive the brake SimVar (Fenix).
  //   3) TEARDOWN (v6.6) — frametime-shape fallback for flights with neither signal (older logs).
  const moveAnchorS = lastMovementEndS(tel);
  let teardownS, trimMethod;
  const tryAnchor = (anchorS, method) => {
    if (anchorS == null) return false;
    const [a, b, c, cut] = trimAtElapsed(ft, cpu, gpu, anchorS - HEAD_TRIM_S);
    if (cut > 0) { ft = a; cpu = b; gpu = c; teardownS = cut; trimMethod = method; return true; }
    return false;
  };
  // v6.15.7: a RECORD NOW session gets the teardown trim ONLY. Both ground-truth anchors assume a
  // real flight — parked at a gate with the brake already set, the brake anchor lands at the start of
  // the recording and would trim the session to nothing; the movement anchor would cut everything
  // after the aircraft last moved, which for a static cinematic is the whole take.
  if (manual) {
    [ft, cpu, gpu, teardownS] = trimTeardownTail(ft, cpu, gpu); trimMethod = 'teardown';
  } else if (!tryAnchor(brakeAnchorS, 'brake') && !tryAnchor(moveAnchorS, 'movement')) {
    [ft, cpu, gpu, teardownS] = trimTeardownTail(ft, cpu, gpu); trimMethod = 'teardown';
  }
  const smoothness = computeSmoothness(ft, cpu, gpu, teardownS, phaseLog, recordingWallStart);
  // v6.9.1/6.9.5: record which end-trim path won so a validation flight is provable at a glance
  // ('brake'/'movement' = a ground-truth anchor drove it; 'teardown' = frametime-shape fallback).
  smoothness.trim_method = trimMethod;
  // v6.12.1: periodic-stutter classification (engine-overload signature vs one-off hitches) — the
  // ResetXPDR-style cadence test over the full trimmed frametimes. Null = flight too short.
  try { smoothness.periodic_stutter = detectPeriodicStutter(ft); } catch (_) {}
  // v6.38.0: felt stutters only count while the sim was in front (time in another app is set aside),
  // and freezes of 1 s or more — which the frame reader has always dropped — are read from the raw CSV
  // and listed. Flights without "window in front" data are untouched (focusForFlight → null).
  try {
    const f = focusForFlight(rawCsvPath, tel, HEAD_TRIM_S, teardownS);
    if (f) {
      smoothness.perceptible_raw = smoothness.perceptible_count;
      smoothness.perceptible_count = f.perceptible_focus;
      smoothness.freeze_count = f.freezes.length;
      smoothness.focus = f;
    }
  } catch (_) {}
  // per-phase VRAM (peak/avg) from the just-written telemetry, merged into the frametime phase stats
  // so each of the 5 phases (incl. departing/arrival taxi) carries both metrics (Dean 2026-07-07).
  try {
    if (tel && smoothness.phases) {
      // v6.15.5: window the VRAM samples to the frames we actually kept, so the trimmed spawn-in and
      // sim-shutdown samples can't drag a phase average (telemetry wall_ms is recording-relative).
      let keptMs = 0; for (const v of ft) keptMs += v;
      const pv = computePhaseVram(tel, HEAD_TRIM_S, HEAD_TRIM_S + keptMs / 1000);
      for (const ph of Object.keys(smoothness.phases)) {
        if (pv[ph]) { smoothness.phases[ph].vram_peak = pv[ph].vram_peak; smoothness.phases[ph].vram_avg = pv[ph].vram_avg; }
      }
    }
  } catch (_) {}
  const sortedFt = ft.slice().sort((a, b) => a - b);

  // v6.11.0: per-flight VATSIM traffic stats (peak/avg pilots within 40nm) from the telemetry rows —
  // additive settings fields; absent on offline flights (the column is blank there).
  try {
    const ti = TELEMETRY_COLUMNS.indexOf('vatsim_traffic');
    const counts = (telemetryRows || []).map(r => Array.isArray(r) ? r[ti] : r.vatsim_traffic)
      .map(v => (v === '' || v == null) ? null : Number(v)).filter(v => v != null && !Number.isNaN(v));
    if (counts.length) {
      settings.vatsim_traffic_peak = Math.max(...counts);
      settings.vatsim_traffic_avg = Math.round(counts.reduce((a, b) => a + b, 0) / counts.length);
    }
  } catch (_) {}

  // v6.11.0: AutoFPS dynamic-TLOD trace sidecar — parsed from the AutoFPS app's own daily log,
  // windowed to this recording, written BEFORE the report so its chart overlay picks it up. Derived +
  // regenerable; missing/unparseable log = simply no sidecar (never fatal). AutoFPS's raw logs are
  // never modified.
  try {
    if (settings.autofps_active && recordingWallStart) {
      const lastWall = (telemetryRows && telemetryRows.length)
        ? recordingWallStart + (Array.isArray(telemetryRows[telemetryRows.length - 1])
            ? telemetryRows[telemetryRows.length - 1][0] : telemetryRows[telemetryRows.length - 1].wall_ms) / 1000
        : Date.now() / 1000;
      writeAutofpsSidecar(sessionDir, recordingWallStart, recordingWallStart, lastWall, null);
    }
  } catch (_) {}

  // 2. summary.json
  const summary = {
    session_id: sessionId,
    timestamp: isoSeconds(now),
    timestamp_display: displayStr(now),
    driver_version: driverVersion,
    sim_version: simVersion,
    settings,
    smoothness,
    vram,
    raw_csv: 'frametimes.csv',
    report: 'report.html',
    notes: settings.simbrief_route || settings.notes || '',
  };
  fs.writeFileSync(path.join(sessionDir, 'summary.json'), JSON.stringify(summary, null, 2));

  // v6.45.0: sunrise / sunset / golden-hour / night at takeoff and landing. Takeoff + landing come from the
  // telemetry phase column; the airports' positions from ABRP's airport list; the clock is the PC clock
  // unless the sim's own clock (sim_clock_offset_s, read over SimConnect) was set more than 15 min away.
  // Set on settings BEFORE the report so its header shows it; copied onto the index entry below.
  try {
    const SUN = require('./sun.js');
    const ft = SUN.flightTimes(SUN.rowsFrom(telemetryRows, TELEMETRY_COLUMNS));
    const ll = SUN.airportIndex(sessionsDir);
    const depLL = settings.dep_icao ? ll.get(String(settings.dep_icao).toUpperCase()) : null;
    const arrLL = settings.arr_icao ? ll.get(String(settings.arr_icao).toUpperCase()) : null;
    if (ft && recordingWallStart && (depLL || arrLL)) {
      settings.sun = SUN.flightSun({ startMs: recordingWallStart * 1000, takeoffS: ft.takeoffS, landingS: ft.landingS,
        depLL, arrLL, simOffsetS: settings.sim_clock_offset_s });
    }
  } catch (_) {}

  // 3. report.html (proven byte-identical writer)
  // v6.17.0: the Flight Debrief ranks this flight against the ones before it, so the report needs the
  // prior index entries. Read the index ONCE here and reuse it for updateIndex + the dashboard below —
  // that's one fewer index read than before, not one more.
  let priorSessions = [];
  try { priorSessions = (readIndex(sessionsDir).sessions || []); } catch (_) {}
  try {
    const html = buildReport(sessionId, settings, smoothness, vram, ft, sortedFt, sessionDir,
      driverVersion, simVersion, priorSessions);
    fs.writeFileSync(path.join(sessionDir, 'report.html'), html);
  } catch (e) { /* report is non-fatal, like Python */ }

  // 4. index + combined dashboard
  const entry = {
    session_id: sessionId, timestamp: summary.timestamp, driver_version: driverVersion,
    sim_version: simVersion, tlod: settings.tlod, olod: settings.olod,
    p99_ft_ms: smoothness.p99_ft_ms, stutter_pct: smoothness.stutter_pct,
    consistency_pct: smoothness.consistency_pct, avg_fps: smoothness.avg_fps,
    peak_vram_mb: vram ? vram.peak_vram_mb : null, frame_count: smoothness.frame_count,
    aircraft: settings.aircraft, route: settings.simbrief_route || '',
    // v6.17.0 — the Flight Debrief ranks a flight against your history, and the index is the only
    // thing it can read cheaply for every prior flight. P99 barely separates them (17.1-21.6 across
    // 47 flights, so a rank on it is noise); frametime STDEV does (0.38-3.37). Duration comes along
    // because a short flight is mostly taxi/descent and reads rough for that reason alone.
    frametime_stdev_ms: smoothness.frametime_stdev_ms, spike_count: smoothness.spike_count,
    perceptible_count: smoothness.perceptible_count, duration_seconds: smoothness.duration_seconds,
    // v6.38.0: freezes of 1 s+ with the sim in front (absent on flights without "window in front" data)
    ...(smoothness.freeze_count != null ? { freeze_count: smoothness.freeze_count } : {}),
    ...(settings.experiment ? { experiment: settings.experiment } : {}),   // Settings Lab tag (absent = normal flight)
    // v6.15.7 RECORD NOW: a deliberate bench session. `excluded` is what every consumer already
    // honours (baseline, coverage, drift, Settings A/B, Scenery), so one flag quarantines it
    // everywhere; `manual_capture` keeps it readable as intentional rather than a failed flight.
    ...(settings.manual_capture ? { manual_capture: true, excluded: true } : {}),
    // flight-context tags (v6.9.0): flown with online traffic (vatsim/batc) and/or AutoFPS (absent = offline, fixed TLOD)
    ...(settings.online_traffic ? { online_traffic: settings.online_traffic } : {}),
    ...(settings.autofps_active ? { autofps_active: true } : {}),
    // v6.22.0: landing performance (touchdown FPM/G/gs/rating/bounce) — absent on flights with no touchdown
    ...(settings.landing ? { landing: settings.landing } : {}),
    // v6.45.0: sun at takeoff / landing (sunrise · sunset · night · day) — absent when it couldn't be worked out
    ...(settings.sun ? { sun: settings.sun } : {}),
    // v6.25.0: Windows ran out of UDP ports during this flight (count of Tcpip 4266 events)
    ...(settings.udp && settings.udp.exhaustion_events && settings.udp.exhaustion_events.length
      ? { udp_exhaustion: settings.udp.exhaustion_events.length } : {}),
    // graphics-settings fingerprint (v6.12.0 Settings A/B): hash of the curated watch keys — a change
    // between consecutive flights = a before/after card. Full snapshot lives in summary.settings.graphics.
    ...(settings.gfx_fp ? { gfx_fp: settings.gfx_fp } : {}),
    // scenery attribution (v6.3.8): dep/arr ICAO + whether each is a 3rd-party scenery the user owns
    ...(settings.dep_icao ? { dep_icao: settings.dep_icao } : {}),
    ...(settings.arr_icao ? { arr_icao: settings.arr_icao } : {}),
    ...(settings.dep_scenery != null ? { dep_scenery: settings.dep_scenery } : {}),
    ...(settings.arr_scenery != null ? { arr_scenery: settings.arr_scenery } : {}),
    timestamp_display: displayStr(now),
    folder: path.join(dateDir(now), folderName),   // relative to Sessions (matches Python os.path.relpath)
  };
  updateIndex(sessionsDir, entry, now);

  const idx = readIndex(sessionsDir);
  try { fs.writeFileSync(path.join(sessionsDir, 'combined_report.html'), buildCombinedReport(idx.sessions)); } catch (e) {}

  return sessionDir;
}

module.exports = { fileSession, computeSmoothness, updateIndex, writeTelemetryCsv, HEAD_TRIM_S };
