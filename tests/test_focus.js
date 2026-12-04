'use strict';
// v6.38.0 — "which window was in front?" + freezes (Dean 2026-12-01).
// Finding: the frame reader has always DROPPED frames of 1 s or more (MAX_VALID_MS), so freezes were
// invisible in every ABRP number. Now: felt stutters (100 ms – 1 s) count only while the sim was in front,
// and frames of 1 s+ are read from the RAW CSV and reported as real freezes (sim in front) or set aside
// (another app in front). Covers the pure split, a replay of Dean's real KDEN→KMSP flight (seven ~2.3 s
// frames in the climb), the full filing path into a throwaway folder, the correction pass agreeing,
// old flights unchanged, and the live helper.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner('focus (window in front + freezes):');
const F = require('../perf/native/focus.js');
const { readTelemetry, readChronological } = require('../perf/native/report_charts.js');
const { corrMetrics, readTrimmedFt } = require('../perf/native/backfill_phases.js');

console.log('1. the split, on made-up frames');
{
  // 120 s flight: a 2.3 s frame at 30 s and at 90 s, a 300 ms hitch at 60 s
  const long = { frames: [{ t: 30, ms: 2300 }, { t: 60, ms: 300 }, { t: 90, ms: 2300 }], endS: 120 };
  const tel = fg => Array.from({ length: 121 }, (_, i) => ({ wall_ms: i * 1000, fg_proc: fg(i) }));
  const a = F.focusAnalysis(long, tel(i => (i >= 25 && i <= 40) ? 'Navigraph Charts' : 'FlightSimulator2024'), 5, 115);
  T('2.3 s frame while Navigraph was in front → set aside, not a freeze', a.away_long === 1 && a.freezes.length === 1, a);
  T('2.3 s frame with the sim in front → a real freeze, at 1:25 into the kept flight', a.freezes[0].ms === 2300 && a.freezes[0].at_s === 85, a.freezes);
  T('300 ms hitch with the sim in front → a felt stutter', a.perceptible_focus === 1 && a.perceptible_away === 0);
  T('time in another app counted (16 s) and named', a.away_s === 16 && a.away_apps[0].name === 'Navigraph Charts', a.away_s);
  const b = F.focusAnalysis(long, tel(i => (i >= 55 && i <= 65) ? 'firefox' : 'FlightSimulator2024'), 5, 115);
  T('300 ms hitch while Firefox was in front → not a felt stutter', b.perceptible_focus === 0 && b.perceptible_away === 1 && b.freezes.length === 2);
  T('frames outside the kept window (spawn-in, shutdown) are ignored', F.focusAnalysis({ frames: [{ t: 2, ms: 3000 }, { t: 118, ms: 3000 }], endS: 120 }, tel(() => 'FlightSimulator2024'), 5, 115).freezes.length === 0);
  T('no "window in front" data (every flight before v6.38.0) → null, nothing changes', F.focusAnalysis(long, tel(() => ''), 5, 115) === null && F.focusAnalysis(long, null, 5, 115) === null);
  T('MSFS 2020 and 2024 both count as "the sim"', F.isSim('FlightSimulator') && F.isSim('FlightSimulator2024') && F.isSim('FlightSimulator2024.exe') && !F.isSim('firefox'));
  const lines = F.debriefLines(a).map(l => l.text).join(' | ');
  T('debrief names the real freeze with time and length', /The sim froze for over a second 1 time while it was in front: 1:25 \(2\.3 s\)/.test(lines), lines);
  T('debrief says how long you were in another app and what was set aside', /You were in another app for 16 s \(Navigraph Charts\)\. 1 long frame from that time isn't counted against the sim\./.test(lines), lines);
  T('a clean flight gets no extra debrief lines', F.debriefLines(F.focusAnalysis({ frames: [], endS: 120 }, tel(() => 'FlightSimulator2024'), 5, 115)).length === 0);
}

console.log("2. Dean's real KDEN→KMSP flight (read-only)");
const KD = path.join(X.APP_DATA, 'Sessions', '2026-12-01', '0941_TLOD100_OLOD120');
let replay = null;
if (fs.existsSync(path.join(KD, 'frametimes.csv'))) {
  const summary = JSON.parse(fs.readFileSync(path.join(KD, 'summary.json'), 'utf8'));
  const csv = path.join(KD, 'frametimes.csv');
  const { ft: allFt } = readChronological(csv);
  const long = F.readLongFrames(csv);
  const big = long.frames.filter(f => f.ms >= 1000 && f.t > 60 && f.t < long.endS - summary.smoothness.stop_trim_s);
  T('FINDING: the normal frame reader drops every frame of 1 s+ (max it keeps: ' + Math.round(allFt.reduce((m, v) => Math.max(m, v), 0)) + ' ms)', allFt.every(v => v < 1000));
  T('…while the raw file holds ' + big.length + ' of them in this flight, around 23–25 min (the climb)', big.length >= 7 && big.slice(0, 7).every(f => f.t / 60 > 22 && f.t / 60 < 27), big.map(f => (f.t / 60).toFixed(1) + 'm:' + Math.round(f.ms)));
  const tel0 = readTelemetry(KD);
  const inject = (from, to, app) => tel0.map(r => Object.assign({}, r, { fg_proc: (r.wall_ms / 60000 >= from && r.wall_ms / 60000 <= to) ? app : 'FlightSimulator2024' }));
  const t = readTrimmedFt(KD, summary);
  const fA = F.focusForFlight(csv, inject(23.0, 26.0, 'Navigraph Charts'), 5, t.teardownS);
  const fB = F.focusForFlight(csv, inject(-1, -1, 'x'), 5, t.teardownS);
  T('if you were in Navigraph then: the 2.3 s frames are set aside (' + fA.away_long + '), no freezes listed', fA.away_long >= 7 && fA.freezes.length === 0, fA);
  T('if the sim was in front: they are ' + fB.freezes.length + ' real freezes (each ≥1 s)', fB.freezes.length >= 7 && fB.freezes.every(f => f.ms >= 1000), fB.freezes.map(f => f.at_s + 's:' + f.ms));
  T('felt stutters with the sim in front all flight = the count already filed (' + summary.smoothness.perceptible_count + '), so history stays comparable', Math.abs(fB.perceptible_focus - summary.smoothness.perceptible_count) <= 1, [fB.perceptible_focus, summary.smoothness.perceptible_count]);
  T('the correction pass (backfill) uses the same numbers as filing', corrMetrics(t.ft, fA).perceptible_count === fA.perceptible_focus && corrMetrics(t.ft, fA).freeze_count === 0);
  T('…and a flight with no "window in front" data is left exactly as it was', F.focusForFlight(csv, tel0, 5, t.teardownS) === null && corrMetrics(t.ft, null).perceptible_raw === undefined);
  replay = { summary, tel0, inject };
} else console.log('  skip (flight not on this machine)');

console.log('3. the real filing path (engine.fileSession into a throwaway folder)');
if (replay) {
  const { fileSession } = require('../perf/native/engine.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-file-'));
  try {
    const sessions = path.join(tmp, 'Sessions'); fs.mkdirSync(sessions);
    const rawCsv = path.join(tmp, '_capture_tmp.csv'); fs.copyFileSync(path.join(KD, 'frametimes.csv'), rawCsv);
    const cols = ['wall_ms', 'phase', 'alt_ft', 'vram_mb', 'sys_ram_pct', 'sys_cpu_pct', 'top_proc', 'top_proc_cpu', 'gspeed_kt', 'vatsim_traffic', 'udp_total', 'udp_top', 'fg_proc'];
    // the sim in front all flight, except 2 minutes of Navigraph in cruise (minute 60–62)
    const rows = replay.inject(60, 62, 'Navigraph Charts').map(r => cols.map(c => r[c] == null ? '' : r[c]));
    const dir = fileSession({ rawCsvPath: rawCsv, settings: JSON.parse(JSON.stringify(replay.summary.settings)), vram: replay.summary.vram,
      startedAt: new Date('2026-12-01T09:41:00'), telemetryRows: rows, phaseLog: [], recordingWallStart: Date.parse('2026-12-01T09:41:00') / 1000,
      stopTrimS: replay.summary.smoothness.stop_trim_s, brakeAnchorS: null, driverVersion: replay.summary.driver_version,
      simVersion: replay.summary.sim_version, sessionsDir: sessions });
    const sj = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    const idx = JSON.parse(fs.readFileSync(path.join(sessions, 'index.json'), 'utf8')).sessions[0];
    T('telemetry.csv gains the fg_proc column', /,fg_proc(,|\s*$)/.test(fs.readFileSync(path.join(dir, 'telemetry.csv'), 'utf8').split(/\r?\n/)[0]));
    T('summary lists the ' + sj.smoothness.freeze_count + ' freezes and keeps felt stutters at the sim-in-front count', sj.smoothness.freeze_count >= 7 && sj.smoothness.perceptible_count === sj.smoothness.focus.perceptible_focus, [sj.smoothness.freeze_count, sj.smoothness.perceptible_count, sj.smoothness.perceptible_raw]);
    T('index entry carries freeze_count + the felt count (Sim Profiles and Compare read these)', idx.freeze_count === sj.smoothness.freeze_count && idx.perceptible_count === sj.smoothness.perceptible_count);
    const rep = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
    T('the flight report debrief warns: "The sim froze for over a second …"', /The sim froze for over a second \d+ times while it was in front: 2\d:\d\d/.test(rep), (rep.match(/The sim froze[^<]*/) || [''])[0]);
    T('…and notes the 2 minutes in Navigraph Charts', /You were in another app for 2 min \(Navigraph Charts\)/.test(rep), (rep.match(/You were in another app[^<]*/) || [''])[0]);
    T('the raw frametimes file is the untouched original', fs.readFileSync(path.join(dir, 'frametimes.csv')).equals(fs.readFileSync(path.join(KD, 'frametimes.csv'))));
  } catch (e) { T('filing crashed: ' + e.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

console.log('4. capture wiring');
{
  const cap = fs.readFileSync(path.join(X.ROOT, 'perf', 'native', 'capture.js'), 'utf8');
  T('one helper started per capture (not one per second) and stopped at the end', /const focus = new FocusSampler\(\)\.start\(\);/.test(cap) && /focus\.stop\(\);/.test(cap));
  T('the helper runs at below-normal priority and exits when ABRP does', /PriorityClass='BelowNormal'/.test(F.helperScript(1)) && /Get-Process -Id 1 -ErrorAction SilentlyContinue/.test(F.helperScript(1)));
  T('the debrief shows the freeze / away lines', /require\('\.\/focus\.js'\)\.debriefLines\(stats\.focus\)/.test(fs.readFileSync(path.join(X.ROOT, 'perf', 'native', 'debrief.js'), 'utf8')));
}

console.log('5. the live helper on this PC');
(async () => {
  const s = new F.FocusSampler().start();
  const t0 = Date.now(); while (!s.latest() && Date.now() - t0 < 12000) await new Promise(r => setTimeout(r, 250));
  T('Windows answers within a few seconds (window in front right now: "' + s.latest() + '")', !!s.latest(), Date.now() - t0);
  const pid = s.pid(); s.stop(); await new Promise(r => setTimeout(r, 1200));
  let alive = false; try { process.kill(pid, 0); alive = true; } catch (_) {}
  T('stopping it ends the helper process (no leftovers)', !alive);
  process.exit(T.done() ? 1 : 0);
})();
