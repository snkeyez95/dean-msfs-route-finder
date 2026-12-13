'use strict';
// v6.39.1 — impossible CPU clock readings are dropped (Dean 2026-12-12). On KPHX→KLAS a Windows
// perf-counter glitch logged the whole flight at ~10x the real clock and the debrief said
// "processor ran 46.42 GHz". Covers: the live reader, the summary, the debrief line, the chart line,
// and the real flight redrawn by the backfill in a throwaway copy (summary.json left as captured).
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const X = require('./lib/extract.js');
const T = X.runner('CPU clock guard:');
const TH = require('../perf/native/thermal.js');
const { TelemetrySampler } = require('../perf/native/telemetry.js');

console.log('1. the ceiling');
T('7 GHz ceiling', TH.CPU_MHZ_MAX === 7000);
T('real clocks pass (4.6 GHz)', TH.cpuMhzOk(4642) === true);
T('glitched clocks fail (46 GHz)', TH.cpuMhzOk(46420) === false);
T('blank / zero fail', !TH.cpuMhzOk(null) && !TH.cpuMhzOk(0));

console.log('2. the live reader blanks an impossible clock');
{
  const s = new TelemetrySampler([], () => {});
  const hdr = '"(PDH-CSV 4.0)","\\\\PC\\Processor(_Total)\\% Processor Time","\\\\PC\\Processor Information(_Total)\\% Processor Performance","\\\\PC\\Processor Information(_Total)\\Processor Frequency"';
  s._onLine(hdr);
  s._onLine('"12/12/2026 20:00:00.000","35.0","136.5","3401.0"');
  T('normal reading kept (4642 MHz)', s.latestCpuMhz() === 4642, s.latestCpuMhz());
  s._onLine('"12/12/2026 20:00:01.000","35.0","1365.0","3401.0"');
  T('10x reading left blank', s.latestCpuMhz() === null, s.latestCpuMhz());
}

console.log('3. summary + debrief');
{
  const cols = ['sys_cpu_pct', 'gpu_temp_c', 'gpu_throttle', 'cpu_mhz'];
  const bad = Array.from({ length: 100 }, () => [40, 55, '0x0', 46420]);
  const s = TH.summarize(bad, cols);
  T('glitched flight: no clock in the summary', s && s.cpu_mhz_med == null && s.gpu_temp_max === 55, s);
  const mixed = Array.from({ length: 100 }, (_, i) => [40, 55, '0x0', i % 2 ? 46420 : 4600]);
  T('mixed flight: only real clocks used', TH.summarize(mixed, cols).cpu_mhz_med === 4600);
  const old = { gpu_temp_max: 55, gpu_temp_avg: 50, cpu_mhz_med: 46420, cpu_mhz_p05: 44744, cpu_sag_s: 0 };
  const txt = TH.debriefLines(old).map(l => l.text).join(' ');
  T('already-saved bad summary: debrief drops the processor part', !/GHz/.test(txt) && /55°C/.test(txt), txt);
  const good = TH.debriefLines({ gpu_temp_max: 60, gpu_temp_avg: 55, cpu_mhz_med: 4370, cpu_mhz_p05: 4280 }).map(l => l.text).join(' ');
  T('normal summary: processor part still shown', /4\.37 GHz/.test(good), good);
}

console.log('4. the real KPHX→KLAS flight, redrawn in a throwaway copy');
const real = path.join(process.env.APPDATA || '', 'A Better Route Planner', 'Sessions', '2026-12-12', '2001_TLOD100_OLOD120');
if (fs.existsSync(path.join(real, 'summary.json'))) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-clock-'));
  try {
    const dst = path.join(tmp, '2026-12-12', '2001_TLOD100_OLOD120');
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(real)) if (f !== 'phases_ext.json') fs.copyFileSync(path.join(real, f), path.join(dst, f));
    const idx = JSON.parse(fs.readFileSync(path.join(real, '..', '..', 'index.json'), 'utf8'));
    const entry = idx.sessions.find(e => e.folder && e.folder.replace(/\\/g, '/') === '2026-12-12/2001_TLOD100_OLOD120');
    fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ version: idx.version, sessions: [entry] }));
    const before = fs.readFileSync(path.join(dst, 'report.html'), 'utf8');
    console.log('  (live report ' + (/46\.42 GHz/.test(before) ? 'still shows the bad clock' : 'already redrawn by the installed app') + ')');
    fs.unlinkSync(path.join(dst, 'report.html')); fs.writeFileSync(path.join(dst, 'report.html'), before);   // regen needs a report to replace
    const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    const h0 = hash(path.join(dst, 'summary.json')), t0 = hash(path.join(dst, 'telemetry.csv'));
    delete require.cache[require.resolve('../perf/native/backfill_phases.js')];
    require('../perf/native/backfill_phases.js').runBackfill(tmp, []);
    const after = fs.readFileSync(path.join(dst, 'report.html'), 'utf8');
    T('redrawn report: no impossible clock', !/4\d\.\d\d GHz/.test(after) && !/GHz/.test(after.slice(after.indexOf('Temps & clocks'), after.indexOf('Temps & clocks') + 200)));
    T('redrawn report: GPU temperature still shown', /graphics card peaked 55°C/.test(after));
    const m = after.match(/"cpu_mhz":\s*(null|\[[^\]]*\])/);
    T('chart: no clock line', m && m[1] === 'null', m && m[1].slice(0, 60));
    const ext = JSON.parse(fs.readFileSync(path.join(dst, 'phases_ext.json'), 'utf8'));
    T('marked fixed once', ext.clock_fix_v === 1 && !!ext.report_trim_v);
    T('v6.39.2: chart has the drag grip + resizable wrapper', /id="ftGrip"/.test(after) && /id="ftWrap"/.test(after) && /cfxChartH/.test(after));
    T('v6.39.2: legend chips at 13px (was 11)', /\.chart-legend \{[^}]*font-size:13px/.test(after));
    T('summary.json + telemetry.csv untouched', hash(path.join(dst, 'summary.json')) === h0 && hash(path.join(dst, 'telemetry.csv')) === t0);
  } catch (e) { T('redraw crashed: ' + e.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (flight not on this machine)');

process.exit(T.done() ? 1 : 0);
