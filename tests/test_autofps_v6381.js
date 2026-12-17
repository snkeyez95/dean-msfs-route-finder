'use strict';
// v6.38.1 — AutoFPS changed its log line in 0.5.7.0-test16: "Dom:32%(#0)" (busiest core) became
// "Load:Main 54% GPU 68% (Tot)" (the sim's main-thread load). ABRP's chart CPU line went blank for every
// flight since. Also: the "video memory line" now follows the user's AutoFPS Hold setting instead of a
// hard-coded 96%. Runs the real parser on Dean's real logs, rebuilds a real flight in a throwaway folder,
// and checks the Sim Profiles verdict + page use the AutoFPS value.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner('AutoFPS v6.38.1:');
const A = require('../perf/native/autofps_log.js');
const P = require('../perf/native/profiles.js');

console.log('1. both log formats');
{
  const oldL = '2026-11-29 19:05:52.410 [INF] [ LODController:UpdateVariables    ] Mode:FSR FPS:59 Pri:FPS TLOD:50 TLODRng:50 OLOD:120 AGL:9 FPM:0 GPU:72% VRAM:76% CPU:63% Dom:32%(#0) Top2Avg:88% MSFS:30% ';
  const newL = '2026-12-01 10:24:57.054 [INF] [ LODController:UpdateVariables    ] Mode:FSR FPS:60 Pri:FPS TLOD:200 TLODRng:50-200 OLOD:120 AGL:32020 FPM:-6 GPU:68% Pwr:262W VRAM:76% Load:Main 54% GPU 68% (Tot) VBgt 61% Head 32% GPU ';
  const o = A.parseTrace(oldL, 0, 9e12)[0], n = A.parseTrace(newL, 0, 9e12)[0];
  T('old builds: busiest core 32% (kind "dom")', o.dom === 32 && o.cpuKind === 'dom' && o.vram === 76 && o.tlod === 50);
  T('test16+ builds: main-thread load 54% (kind "main"), TLOD 200 + VRAM 76% still read', n.dom === 54 && n.cpuKind === 'main' && n.tlod === 200 && n.vram === 76, n);
  T('a line with neither field still gives TLOD (no CPU value)', (() => { const x = A.parseTrace(newL.replace(/Load:Main \d+% /, ''), 0, 9e12)[0]; return x.tlod === 200 && x.dom === null && x.cpuKind === null; })());
}

console.log("2. Dean's real AutoFPS logs (read-only)");
const LOGD = path.join(process.env.APPDATA || '', 'MSFS_AutoFPS', 'log');
// newest log that actually holds a flight: AutoFPS also writes a log when opened without the sim (no samples)
const newest = fs.existsSync(LOGD) ? fs.readdirSync(LOGD).filter(n => /\.log$/.test(n)).sort().reverse()
  .find(n => /UpdateVariables/.test(fs.readFileSync(path.join(LOGD, n), 'utf8'))) || null : null;
if (newest) {
  const s = A.parseTrace(fs.readFileSync(path.join(LOGD, newest), 'utf8'), 0, 9e12);
  T('newest log ' + newest + ': ' + s.length + ' samples, every one with a CPU value', s.length > 50 && s.every(x => x.dom != null), s.filter(x => x.dom == null).length + ' missing');
} else console.log('  skip (no AutoFPS logs)');

console.log('3. a real recent flight rebuilt in a throwaway folder (KLAX→KLAS, 1 Dec)');
const SESS = path.join(X.APP_DATA, 'Sessions');
const FOLDER = path.join('2026-12-01', '1828_TLOD100_OLOD120');
const src = path.join(SESS, FOLDER);
if (fs.existsSync(path.join(src, 'autofps_trace.json')) && fs.existsSync(path.join(LOGD, 'MSFS_AutoFPS_20261201_181451.log'))) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afps6381-'));
  try {
    const dst = path.join(tmp, FOLDER); fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
    // the flight as it was before this fix: a v2 trace whose CPU field is empty everywhere
    const tr = JSON.parse(fs.readFileSync(path.join(dst, 'autofps_trace.json'), 'utf8'));
    tr.v = 2; delete tr.cpu_src; tr.samples = tr.samples.map(x => { const y = x.slice(); y[5] = null; return y; });
    fs.writeFileSync(path.join(dst, 'autofps_trace.json'), JSON.stringify(tr));
    const idx = JSON.parse(fs.readFileSync(path.join(SESS, 'index.json'), 'utf8'));
    const entry = idx.sessions.find(s => s.folder.replace(/\//g, '\\') === FOLDER);
    fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ version: '1.0', sessions: [Object.assign({}, entry, { folder: FOLDER })] }));
    const before = fs.readFileSync(path.join(dst, 'report.html'), 'utf8');
    require('../perf/native/backfill_phases.js').runBackfill(tmp, []);
    const after = JSON.parse(fs.readFileSync(path.join(dst, 'autofps_trace.json'), 'utf8'));
    T('the trace is rebuilt from the surviving log: v3+, CPU = main-thread load', after.v >= 3 && after.cpu_src === 'main' && after.samples.filter(x => x[5] != null).length > 300, [after.v, after.cpu_src]);
    // a rebuild anchors on the flight's start time (to the second), so the window can differ by a sample or two
    const med = a => { const s = a.map(x => x[1]).sort((p, q) => p - q); return s[s.length >> 1]; };
    T('TLOD trace the same flight (' + after.samples.length + ' vs ' + tr.samples.length + ' samples, median TLOD ' + med(after.samples) + ' vs ' + med(tr.samples) + ')',
      Math.abs(after.samples.length - tr.samples.length) <= Math.max(5, tr.samples.length * 0.05) && Math.abs(med(after.samples) - med(tr.samples)) <= 5);
    const rep = fs.readFileSync(path.join(dst, 'report.html'), 'utf8');
    T('the flight report redraws with the CPU line, tagged main-thread (chart names it "Main thread load (AutoFPS)")',
      rep !== before && /"cpu":\s*\[\[/.test(rep) && /"cpu_kind":\s*"main"/.test(rep) && /CHART\.cpu_kind==='main'\?'Main thread load \(AutoFPS\)'/.test(rep));
    T("Dean's real flight folder was not touched", JSON.parse(fs.readFileSync(path.join(src, 'autofps_trace.json'), 'utf8')).samples.length === tr.samples.length);
    const again = fs.statSync(path.join(dst, 'autofps_trace.json')).mtimeMs;
    require('../perf/native/backfill_phases.js').runBackfill(tmp, []);
    T('runs once: a second pass leaves the rebuilt trace alone', fs.statSync(path.join(dst, 'autofps_trace.json')).mtimeMs === again);
  } catch (e) { T('rebuild crashed: ' + e.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (flight or its AutoFPS log not on this machine)');

console.log('4. the video-memory line follows your AutoFPS Hold setting');
{
  const real = A.readVramLimits();
  T('reads your AutoFPS VRAM+ limits (Hold ' + (real && real.hold) + ', Reduce ' + (real && real.reduce) + ', Recovery ' + (real && real.recovery) + ')', !real || (real.hold >= 50 && real.hold <= 102));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afpscfg-'));
  const cfg = path.join(tmp, 'MSFS2024_AutoFPS.config');
  fs.writeFileSync(cfg, '<configuration><appSettings><add key="VRAMPlusEnabled" value="true" /><add key="VRAMOverflowHoldTLOD" value="92" /><add key="VRAMOverflowReduceTLOD" value="95" /></appSettings></configuration>');
  T('Hold 92 in the config → ABRP line 92%', A.readVramLimits(cfg).hold === 92);
  fs.writeFileSync(cfg, '<add key="VRAMOverflowHoldTLOD" value="banana" />');
  T('an unreadable value → null (ABRP falls back to 96%)', A.readVramLimits(cfg) === null && A.readVramLimits(path.join(tmp, 'missing.config')) === null);
  fs.rmSync(tmp, { recursive: true, force: true });
  // verdict: a change that peaks at 93% video memory passes against 96%, but costs headroom against a 92% Hold
  const BASE = { 'Graphics/SSR/Quality': 2 }, EXP = { 'Graphics/SSR/Quality': 3 };
  let t0 = Date.parse('2026-12-02T10:00:00Z');
  const fl = (vals, vram) => ({ session_id: 's' + (t0 += 3600e3), timestamp: new Date(t0).toISOString().slice(0, 19), aircraft: 'Fenix', p99: 17.6, felt: 8,
    dur: 3600, vram, vramTotal: 12288, gpu: 11, cpuBound: 70, afps: 'off', traffic: 'offline', excluded: false, taxiEnds: [], settings: { graphics: Object.assign({}, vals) } });
  const flights = [fl(BASE, 10800), fl(BASE, 10850), fl(BASE, 10820), fl(EXP, 11430), fl(EXP, 11420), fl(EXP, 11440)];
  const exp = { values: EXP, baseValues: BASE, budget: 3 };
  const v96 = P.experimentVerdict(exp, flights), v92 = P.experimentVerdict(exp, flights, { vramCap: 0.92 });
  T('93% peak with the default 96% line → passes', v96.passed === true, v96.verdict);
  T('93% peak with your Hold at 92% → "costs video-memory headroom"', v92.verdict === 'costs' && v92.vramOnly === true && /92% line/.test(v92.sentence), v92.sentence);
  const store = fs.readFileSync(path.join(X.ROOT, 'perf', 'native', 'profiles_store.js'), 'utf8');
  T('every Sim Profiles verdict goes through the AutoFPS-aware helper', !/P\.experimentVerdict\(/.test(store.replace('const V = (e, fl) => P.experimentVerdict(e, fl, { vramCap: vramCap() });', '')) && /vramCap: vramCap\(\)/.test(store));
  T('the page shows the line from list() (vramCap), not a hard-coded 96', /_SP\.vramCap\|\|0\.96/.test(X.html));
}

process.exit(T.done() ? 1 : 0);
