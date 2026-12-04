'use strict';
// v6.39.0 — GPU temperature + throttle reasons and the effective CPU clock, logged per flight
// (Dean 2026-12-04: "curious to have this information"). Covers the pure summary + debrief rules, the
// live samplers on this PC, the column lockstep, and a real flight (KDEN→KMSP, 1 Dec) filed end-to-end
// into a throwaway folder with thermal readings added — summary, debrief line, chart data, chip names.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner('thermal (GPU temp + CPU clock):');
const TH = require('../perf/native/thermal.js');
const { TELEMETRY_COLUMNS } = (() => { const s = fs.readFileSync(path.join(X.ROOT, 'perf/native/engine.js'), 'utf8');
  return { TELEMETRY_COLUMNS: s.match(/const TELEMETRY_COLUMNS = \[([^\]]+)\]/)[1].split(',').map(x => x.trim().replace(/'/g, '')) }; })();

console.log('1. the summary + debrief rules, on made-up seconds');
{
  const cols = TELEMETRY_COLUMNS;
  const row = (o) => cols.map(c => o[c] == null ? '' : o[c]);
  // 600 s: GPU 60→75°C, routine power cap half the time; CPU 4.7 GHz under load, idles to 1.2 GHz on a
  // loading screen (light load — must NOT count as sag)
  const calm = Array.from({ length: 600 }, (_, i) => row({ sys_cpu_pct: i < 30 ? 5 : 40,
    gpu_temp_c: 60 + Math.round(i / 40), gpu_throttle: i % 2 ? '0x4' : '0x0', cpu_mhz: i < 30 ? 1200 : 4700 }));
  const s = TH.summarize(calm, cols);
  T('GPU peak / average temperature', s.gpu_temp_max === 75 && s.gpu_temp_avg >= 66 && s.gpu_temp_avg <= 68, s);
  T('routine power cap is counted but is not "heat"', s.gpu_power_limited_s === 300 && s.gpu_heat_limited_s === 0);
  T('a CPU idling down on a light-load loading screen is NOT throttling (sag 0)', s.cpu_sag_s === 0 && s.cpu_mhz_med === 4700, s);
  const ln = TH.debriefLines(s);
  T('calm flight → one plain info line, nothing flagged', ln.length === 1 && ln[0].tone === 'dim' && /75°C/.test(ln[0].text) && /4\.70 GHz typical, lowest 4\.70 GHz/.test(ln[0].text), ln);
  // hot flight: 2 min of thermal slowdown + 1 min of CPU at 3.6 GHz under load
  const hot = Array.from({ length: 600 }, (_, i) => row({ sys_cpu_pct: 45,
    gpu_temp_c: i >= 300 && i < 420 ? 86 : 70, gpu_throttle: i >= 300 && i < 420 ? '0x24' : '0x4',
    cpu_mhz: i >= 100 && i < 160 ? 3600 : 4700 }));
  const h = TH.summarize(hot, cols);
  T('thermal bits (0x20) counted as heat: 120 s', h.gpu_heat_limited_s === 120, h);
  T('CPU under load below 85% of normal: 60 s', h.cpu_sag_s === 60, h);
  const hl = TH.debriefLines(h);
  T('hot flight → heat line + clock line, both flagged, both plain English', hl.length === 3 && hl[1].tone === 'bad' && /heat for 2 min/.test(hl[1].text) && /below 85%/.test(hl[2].text), hl.map(l => l.text));
  T('a flight with none of these columns (older flights) → no summary, no lines', TH.summarize([row({ sys_cpu_pct: 40 })], cols) === null && TH.debriefLines(null).length === 0);
}

console.log('2. wiring');
{
  T('telemetry columns end with gpu_temp_c, gpu_throttle, cpu_mhz', TELEMETRY_COLUMNS.slice(-3).join() === 'gpu_temp_c,gpu_throttle,cpu_mhz');
  const cap = fs.readFileSync(path.join(X.ROOT, 'perf/native/capture.js'), 'utf8');
  T('capture writes them last, from the GPU sampler + the CPU counter', /latestThermal[\s\S]*gpu_temp_c[\s\S]*gpu_throttle[\s\S]*latestCpuMhz|latestCpuMhz[\s\S]*gpu_temp_c[\s\S]*gpu_throttle[\s\S]*cpu_mhz/.test(cap));
  const vr = fs.readFileSync(path.join(X.ROOT, 'perf/native/vram.js'), 'utf8');
  T('the GPU sampler only adds the fields after nvidia-smi accepts them (VRAM line can\'t be lost)', /this\._ext \? EXT_QUERY : 'memory\.used,utilization\.gpu'/.test(vr));
}

console.log('3. live samplers on this PC (read-only)');
{
  const { VramSampler } = require('../perf/native/vram.js');
  const v = new VramSampler(500);
  if (v.available) {
    T('this driver accepts the temperature + throttle query', v._ext === true);
  } else console.log('  skip (no NVIDIA card)');
}

console.log('4. a real flight filed end-to-end with thermal readings (throwaway folder)');
const KD = path.join(X.APP_DATA, 'Sessions', '2026-12-01', '0941_TLOD100_OLOD120');
if (fs.existsSync(path.join(KD, 'frametimes.csv'))) {
  const { fileSession } = require('../perf/native/engine.js');
  const { readTelemetry } = require('../perf/native/report_charts.js');
  const summary = JSON.parse(fs.readFileSync(path.join(KD, 'summary.json'), 'utf8'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thermal-file-'));
  try {
    const sessions = path.join(tmp, 'Sessions'); fs.mkdirSync(sessions);
    const rawCsv = path.join(tmp, '_capture_tmp.csv'); fs.copyFileSync(path.join(KD, 'frametimes.csv'), rawCsv);
    const tel = readTelemetry(KD);
    const rows = tel.map((r, i) => TELEMETRY_COLUMNS.map(c => {
      if (c === 'gpu_temp_c') return 62 + (i % 600 < 300 ? 0 : 9);
      if (c === 'gpu_throttle') return '0x4';
      if (c === 'cpu_mhz') return 4650;
      return r[c] == null ? '' : r[c];
    }));
    const dir = fileSession({ rawCsvPath: rawCsv, settings: JSON.parse(JSON.stringify(summary.settings)), vram: summary.vram,
      startedAt: new Date('2026-12-01T09:41:00'), telemetryRows: rows, phaseLog: [], recordingWallStart: Date.parse('2026-12-01T09:41:00') / 1000,
      stopTrimS: summary.smoothness.stop_trim_s, brakeAnchorS: null, driverVersion: summary.driver_version,
      simVersion: summary.sim_version, sessionsDir: sessions });
    const sj = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    T('summary.settings.thermal written (peak 71°C, CPU 4.65 GHz)', sj.settings.thermal && sj.settings.thermal.gpu_temp_max === 71 && sj.settings.thermal.cpu_mhz_med === 4650, sj.settings.thermal);
    const hdr = fs.readFileSync(path.join(dir, 'telemetry.csv'), 'utf8').split(/\r?\n/)[0];
    T('telemetry.csv header ends with the three new columns', /,gpu_temp_c,gpu_throttle,cpu_mhz\s*$/.test(hdr));
    const rep = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
    T('the debrief shows "Temps & clocks: graphics card peaked 71°C … processor ran 4.65 GHz"', /Temps &amp; clocks: graphics card peaked 71°C|Temps & clocks: graphics card peaked 71°C/.test(rep) && /4\.65 GHz/.test(rep));
    T('the chart carries both new lines', /"gpu_temp":\s*\[\[/.test(rep) && /"cpu_mhz":\s*\[\[/.test(rep));
    T('chip names: "GPU temp (avg … peak …°C)" and "CPU clock (… GHz typical …)"', /GPU temp \(avg /.test(rep) && /GHz typical/.test(rep));
    T('both start hidden (the chart is busy already)', /\['VRAM','Busiest core','Headroom','GPU temp','CPU clock'\]/.test(rep));
    T("Dean's real flight folder untouched", fs.readFileSync(path.join(KD, 'telemetry.csv'), 'utf8').split(/\r?\n/)[0].indexOf('gpu_temp_c') < 0);
    if (process.env.ABRP_KEEP_PREVIEW) fs.copyFileSync(path.join(dir, 'report.html'), process.env.ABRP_KEEP_PREVIEW);
  } catch (e) { T('filing crashed: ' + e.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (flight not on this machine)');

process.exit(T.done() ? 1 : 0);
