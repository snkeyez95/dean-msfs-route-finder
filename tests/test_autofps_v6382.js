'use strict';
// v6.38.2 — AutoFPS 0.5.7.0-test19+ dropped "Load:Main N%" from its 10 s log line ("Load:Limit GPU 60%" now),
// so the chart's main-thread line went blank again. The number moved to a per-second Log+ line
// (OutputPerfLog: "Nat 30.0 ... Main 25.4 ... Head 1% GPU"). ABRP now reads that line for the main-thread
// line (Main ms ÷ native frame time) and a new headroom line, and records AutoFPS's Auto+ / Cap FPS switches.
// Runs the real parser on Dean's real logs and rebuilds a real flight (KPHX→KSBP, 4 Dec) in a throwaway folder.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner('AutoFPS v6.38.2:');
const A = require('../perf/native/autofps_log.js');
const G = require('../perf/native/gfx_watch.js');

console.log('1. the new per-second line folds into the 10 s samples');
{
  const L = (ts, body) => '2026-12-04 ' + ts + ' [DBG] [ LODController:OutputPerfLog      ] FPS:59.8/59.1/Δ-0.2 TLOD:50/200 AGL:9 MSFS:FT 33.6 Nat 30.0 (MSFS) ' + body;
  const U = ts => '2026-12-04 ' + ts + ' [INF] [ LODController:UpdateVariables    ] Mode:FSR FPS:60 Pri:FPS TLOD:200 TLODRng:50-200 OLOD:120 AGL:9 FPM:0 GPU:99% Pwr:249W VRAM:86% Load:Limit GPU 99% VBgt 70% Head 1% GPU ';
  const txt = [
    L('10:00:01.0', 'Main 15.0 Rdr 9 Mnp 8 UI 5 GfxQ 20ms Load:Limit GPU 70% VBgt 60% Head 30% GPU GPU:70% VRAM:80%'),
    L('10:00:02.0', 'Main 18.0 Rdr 9 Mnp 8 UI 5 GfxQ 20ms Load:Limit GPU 90% VBgt 60% Head 4% GPU GPU:90% VRAM:80%'),
    L('10:00:03.0', 'Main 21.0 Rdr 9 Mnp 8 UI 5 GfxQ 20ms Load:Limit GPU 80% VBgt 60% Head 12% GPU GPU:80% VRAM:80%'),
    U('10:00:09.9'),
  ].join('\n');
  const s = A.parseTrace(txt, 0, 9e12);
  T('one 10 s sample', s.length === 1, s.length);
  T('main-thread % = median Main ms ÷ (1000/Nat): 18 ms at 30 fps = 54%', s[0].dom === 54 && s[0].cpuKind === 'main', s[0]);
  T('headroom = the LOWEST of the window (4%), measured against the GPU', s[0].head === 4 && s[0].headKind === 'GPU', s[0]);
  T('TLOD + VRAM still read from the 10 s line', s[0].tlod === 200 && s[0].vram === 86);
  const old = A.parseTrace('2026-12-01 10:24:57.054 [INF] [ LODController:UpdateVariables    ] Mode:FSR FPS:60 Pri:FPS TLOD:200 TLODRng:50-200 OLOD:120 AGL:32020 FPM:-6 GPU:68% Pwr:262W VRAM:76% Load:Main 54% GPU 68% (Tot) VBgt 61% Head 32% GPU ', 0, 9e12)[0];
  T('test16–18 line (Load:Main + Head on the 10 s line) still reads main 54% + headroom 32%', old.dom === 54 && old.head === 32);
}

console.log("2. Dean's real AutoFPS logs (read-only)");
const LOGD = path.join(process.env.APPDATA || '', 'MSFS_AutoFPS', 'log');
const logs = fs.existsSync(LOGD) ? fs.readdirSync(LOGD).filter(n => /\.log$/.test(n)) : [];
let tried = 0;
for (const n of logs) {
  const s = A.parseTrace(fs.readFileSync(path.join(LOGD, n), 'utf8'), 0, 9e12);
  if (s.length < 50) continue;
  tried++;
  T(n + ': ' + s.length + ' samples, main-thread + headroom on every one', s.every(x => x.dom != null && x.head != null),
    s.filter(x => x.dom == null).length + ' without CPU, ' + s.filter(x => x.head == null).length + ' without headroom');
}
if (!tried) console.log('  skip (no flight-length AutoFPS logs)');

console.log('3. a real flight rebuilt in a throwaway folder (KPHX→KSBP, 4 Dec, AutoFPS test20)');
const SESS = path.join(X.APP_DATA, 'Sessions');
const FOLDER = path.join('2026-12-04', '1044_TLOD100_OLOD120');
const src = path.join(SESS, FOLDER);
if (fs.existsSync(path.join(src, 'autofps_trace.json')) && logs.some(n => n.startsWith('MSFS_AutoFPS_20261204'))) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afps6382-'));
  try {
    const dst = path.join(tmp, FOLDER); fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
    // put the copy back in its as-filed state (v3, no CPU values) — the real one may already be repaired
    const real = JSON.parse(fs.readFileSync(path.join(dst, 'autofps_trace.json'), 'utf8'));
    const before = { v: 3, recording_wall_start: real.recording_wall_start, cpu_src: null, stats: real.stats,
      samples: real.samples.map(x => [x[0], x[1], x[2], x[3], x[4], null]) };
    fs.writeFileSync(path.join(dst, 'autofps_trace.json'), JSON.stringify(before));
    try { const e = JSON.parse(fs.readFileSync(path.join(dst, 'phases_ext.json'), 'utf8')); delete e.report_trim_v; fs.writeFileSync(path.join(dst, 'phases_ext.json'), JSON.stringify(e)); } catch (_) {}
    fs.copyFileSync(path.join(src, 'report.html'), path.join(dst, 'report.html'));
    const idx = JSON.parse(fs.readFileSync(path.join(SESS, 'index.json'), 'utf8'));
    const entry = idx.sessions.find(s => s.folder.replace(/\//g, '\\') === FOLDER);
    fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ version: '1.0', sessions: [Object.assign({}, entry, { folder: FOLDER })] }));
    require('../perf/native/backfill_phases.js').runBackfill(tmp, []);
    const after = JSON.parse(fs.readFileSync(path.join(dst, 'autofps_trace.json'), 'utf8'));
    T('the flight as filed had no CPU line (v3, every CPU value empty)', before.v === 3 && before.samples.every(x => x[5] == null));
    T('rebuilt: v4, main-thread line + GPU headroom on every sample', after.v === 4 && after.cpu_src === 'main' && after.head_src === 'GPU'
      && after.samples.every(x => x[5] != null && x[6] != null), [after.v, after.cpu_src, after.head_src]);
    T('same TLOD trace (' + after.samples.length + ' vs ' + before.samples.length + ' samples)', Math.abs(after.samples.length - before.samples.length) <= 5);
    const rep = fs.readFileSync(path.join(dst, 'report.html'), 'utf8');
    T('the report redraws with both lines in its chart data', /"cpu":\s*\[\[/.test(rep) && /"head":\s*\[\[/.test(rep) && /"head_src":\s*"GPU"/.test(rep) && /"cpu_kind":\s*"main"/.test(rep));
    T('the chart names the new line "GPU headroom (AutoFPS)"', /GPU headroom \(AutoFPS\)/.test(rep));
    T("Dean's real flight folder was not touched by this test", JSON.parse(fs.readFileSync(path.join(src, 'autofps_trace.json'), 'utf8')).v === real.v);
    const m1 = fs.statSync(path.join(dst, 'autofps_trace.json')).mtimeMs;
    require('../perf/native/backfill_phases.js').runBackfill(tmp, []);
    T('runs once: a second pass leaves it alone', fs.statSync(path.join(dst, 'autofps_trace.json')).mtimeMs === m1);
    if (process.env.ABRP_KEEP_PREVIEW) { fs.copyFileSync(path.join(dst, 'report.html'), process.env.ABRP_KEEP_PREVIEW); }
  } catch (e) { T('rebuild crashed: ' + e.stack, false); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else console.log('  skip (flight or its AutoFPS log not on this machine)');

console.log('4. AutoFPS Auto+ / Cap FPS are recorded per flight and count as a settings change');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afpscfg2-'));
  const cfg = path.join(tmp, 'MSFS2024_AutoFPS.config');
  const base = '<add key="minTLod" value="50" /><add key="maxTLod" value="200" />';
  fs.writeFileSync(cfg, '<configuration><appSettings>' + base + '<add key="autoPlus2D" value="false" /><add key="CapFpsEnabled" value="false" /></appSettings></configuration>');
  const off = G.readAutofpsCfg(cfg);
  T('both off → no extra fields (older flights keep the same fingerprint)', off && !('autoplus' in off) && !('capfps' in off), off);
  fs.writeFileSync(cfg, '<configuration><appSettings>' + base + '<add key="autoPlus2D" value="true" /><add key="CapFpsEnabled" value="True" /></appSettings></configuration>');
  const on = G.readAutofpsCfg(cfg);
  T('both on → autoplus + capfps recorded', on.autoplus === true && on.capfps === true, on);
  fs.rmSync(tmp, { recursive: true, force: true });
  const real = G.readAutofpsCfg();
  T("your AutoFPS config reads (TLOD " + (real && real.min) + '–' + (real && real.max) + ', Auto+ ' + (real && real.autoplus ? 'on' : 'off') + ')', !real || (real.min > 0 && real.max >= real.min));
  // the Settings A/B lane: Auto+ on starts a new run, with a change line naming it
  const fns = new Function('_abWatch', ['_abRuns', '_abChanges'].map(n => X.grab(n)).join(';\n') + ';\nreturn { _abRuns, _abChanges };')([]);
  const f = (ts, ap) => ({ timestamp: ts, gfx_fp: 'g1', autofps_active: true, autofps_cfg: Object.assign({ min: 50, max: 200 }, ap ? { autoplus: true } : {}) });
  const r = fns._abRuns([f('2026-12-01', false), f('2026-12-02', false), f('2026-12-05', true)]);
  T('Auto+ turned on → a new Settings A/B run', r.autofps.length === 2, r.autofps.length);
  const ch = fns._abChanges(r.autofps[0], r.autofps[1], true);
  T('…and the change card says "AutoFPS Auto+ Off → On"', ch.some(c => c.label === 'AutoFPS Auto+' && c.from === 'Off' && c.to === 'On'), JSON.stringify(ch));
  const store = fs.readFileSync(path.join(X.ROOT, 'perf', 'native', 'profiles_store.js'), 'utf8');
  T('Sim Profiles shows Auto+ next to the AutoFPS band (and test verdicts note a mismatch)', /ac\.autoplus \? ' Auto\+'/.test(store));
}

process.exit(T.done() ? 1 : 0);
