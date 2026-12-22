'use strict';
// v6.43.0 — the 2026-12-19 full audit. Guards each fix where it could quietly come back:
//   1. background polling: no PowerShell vPilot scan, no process spawn behind the 7 s capture badge,
//      the 6 s sim-close watcher no longer blocks ABRP's main process
//   2. broken Community links are seen, removed and replaced (REAL junctions on disk)
//   3. airspace data refreshes itself after one AIRAC cycle
//   4. route/app text is escaped before it reaches the page
//   5. the installer no longer ships dev files; dead code stays gone
// Surfaces (rule 9): the Live ATC settings panel and the Companion Apps list are rendered by the REAL
// index.html functions against Dean's REAL saved config (which still carries autoStartVpilot:true).
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner();
const html = X.html;
const ROOT = path.resolve(__dirname, '..');
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

let realCfg = null;
try { realCfg = JSON.parse(fs.readFileSync(path.join(X.APP_DATA, 'config.json'), 'utf8')); } catch (_) {}

console.log('1. background polling:');
{
  T('no vPilot watcher code left in the renderer', !/vpilotWatch|isVpilotRunning|startVpilotWatch|vSetAutoVpilot/.test(html));
  T('no 20 s interval anywhere in the renderer', !/setInterval\([^)]*,\s*20000\)/.test(html));
  T('latcToggle takes just (on)', /async function latcToggle\(on\)\{/.test(html));
  const icr = X.grab('isCaptureRunning', mainSrc);
  T('capture-badge check (every 7 s) spawns no process', !/spawn|tasklist|execFile/.test(icr), icr.slice(0, 120));
  const sfw = X.grab('startFlightWatch', mainSrc);
  T('sim-close watcher uses the async check, never the blocking one', /isMsfsRunningAsync\(\)/.test(sfw) && !/isMsfsRunning\(\)/.test(sfw));
  T('sim-close watcher never stacks overlapping checks', /if \(busy\) return/.test(sfw));
  T('msfs-running IPC is async', /ipcMain\.handle\('msfs-running', \(\) => isMsfsRunningAsync\(\)/.test(mainSrc));
  T('the async check uses execFile (non-blocking)', /execFile\('tasklist'/.test(X.grab('isMsfsRunningAsync', mainSrc)));
}

console.log('\n2. broken Community links (real junctions):');
{
  const J = require(path.join(ROOT, 'lib', 'junctions.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-junc-'));
  try {
    const tgt = path.join(dir, 'scenery'), tgt2 = path.join(dir, 'scenery-v2'), link = path.join(dir, 'Community-link');
    fs.mkdirSync(tgt); fs.mkdirSync(tgt2);
    T('nothing there → none', J.linkState(link) === 'none');
    T('ensureLink creates', J.ensureLink(tgt, link) === 'created' && J.linkState(link) === 'link');
    T('a working link is left alone', J.ensureLink(tgt, link) === 'exists');
    fs.rmSync(tgt, { recursive: true });                       // the add-on folder is renamed/deleted
    T('target gone → seen as BROKEN (existsSync alone says "nothing")', J.linkState(link) === 'broken' && !fs.existsSync(link));
    T('switching back on REPLACES the broken link (was EEXIST before)', J.ensureLink(tgt2, link) === 'replaced-broken' && J.linkState(link) === 'link');
    fs.rmSync(tgt2, { recursive: true });
    T('switching off REMOVES a broken link (was silently left before)', J.removeLink(link) === 'removed' && J.linkState(link) === 'none');
    T('removing again is harmless', J.removeLink(link) === 'absent');
    const real = path.join(dir, 'RealFolder'); fs.mkdirSync(real);
    T('a REAL folder is never removed', J.removeLink(real) === 'real' && fs.existsSync(real));
    T('…and never overwritten by a link', J.ensureLink(tgt, real) === 'real');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  T('main.js links/unlinks only through lib/junctions.js', !/symlinkSync/.test(mainSrc) && (mainSrc.match(/JUNC\.(ensureLink|removeLink)/g) || []).length >= 5);
}

console.log('\n3. airspace data age:');
{
  const isStale = new Function(X.grab('airspaceIsStale', mainSrc).replace('function airspaceIsStale', 'const AIRSPACE_MAX_AGE_MS=28*24*60*60*1000; return function'))();
  const now = Date.UTC(2026, 11, 19), day = 86400000;
  T('27 days old → still fresh', !isStale(now - 27 * day, now));
  T('29 days old → refresh', isStale(now - 29 * day, now));
  T('no timestamp → refresh', isStale(undefined, now) && isStale(0, now));
  let cache = null; try { cache = JSON.parse(fs.readFileSync(path.join(X.APP_DATA, 'airspace.json'), 'utf8')); } catch (_) {}
  if (cache) T("Dean's real cache (" + (cache.ts ? new Date(cache.ts).toISOString().slice(0, 10) : 'no date') + ') is detected as stale', isStale(cache.ts, Date.now()));
  T('a failed refresh falls back to the cached copy', /refresh failed — using the cached copy/.test(mainSrc) && /if\(cachedJ\) return fromCache\(cachedJ, true\)/.test(mainSrc));
}

console.log('\n4. escaping:');
{
  const escFn = new Function(X.grab('esc') + '; return esc;')();
  T('esc escapes markup', escFn('<img src=x onerror=1>&"\'') === '&lt;img src=x onerror=1&gt;&amp;&quot;&#39;');
  T('esc no longer throws on a number', escFn(737) === '737');
  T('esc keeps old empty behaviour', escFn(null) === '' && escFn(undefined) === '' && escFn('') === '');
  const raw = /\$\{(airline|route\.airline|route\.callsign|realRoute\.airline|realRoute\.callsign)\|\|/.test(html);
  T('route cards no longer drop airline/callsign in raw', !raw);
  // SURFACE: Companion Apps list, real renderer, hostile app name
  const els = {};
  const sb = new Function('S', 'esc', 'document', 'window', X.grab('renderQlAppList') + ';' + X.grab('_paintQlAppList') + '; return renderQlAppList;');
  const doc = { getElementById: id => (els[id] = els[id] || { innerHTML: '' }) };
  const apps = (realCfg && realCfg.quickLaunchApps && realCfg.quickLaunchApps.length) ? realCfg.quickLaunchApps.slice() : [];
  apps.push({ name: '<b id="pwn">X</b>', path: 'C:\\x.exe', autoStart: true });
  sb({ cfg: { quickLaunchApps: apps } }, escFn, doc, { api: {} })();
  const qh = els['ql-app-list-comp'].innerHTML;
  T("SURFACE Companion Apps list: Dean's real apps still listed", apps.slice(0, -1).every(a => qh.includes(escFn(a.name))), apps.length - 1 + ' real app(s)');
  T('SURFACE Companion Apps list: a hostile name shows as text, not markup', qh.includes('&lt;b id=&quot;pwn&quot;&gt;') && !qh.includes('<b id="pwn">'));
}

console.log('\n5. Live ATC settings panel — real renderer, real config:');
{
  const els = {};
  const document = { getElementById: id => (els[id] = els[id] || { innerHTML: '' }) };
  const S = { cfg: JSON.parse(JSON.stringify(realCfg || { vatsim: { autoStartVpilot: true } })) };
  const src = X.grab('esc') + '\n' + X.grab('vCfg') + '\n' + X.grab('atisSourceResolved') + '\n' + X.grab('renderVatsimSettings') + '\nreturn renderVatsimSettings;';
  new Function('S', 'document', 'window', src)(S, document, { api: { saveConfig(){} } })();
  const vh = (els['vatsim-settings'] || {}).innerHTML || '';
  T('panel renders', vh.length > 500, vh.length + ' chars');
  T('saved config still says autoStartVpilot:true (the case under test)', !realCfg || !realCfg.vatsim || realCfg.vatsim.autoStartVpilot !== false);
  T('…and the vPilot auto-start checkbox is GONE from the panel', !/vPilot/i.test(vh));
  T('…the other Behavior rows are still there', /VATSIM&rdquo; button on weather cards/.test(vh) && /ATIS when it/.test(vh));
}

console.log('\n6. installer contents + dead code:');
{
  const files = pkg.build.files;
  for (const ex of ['!tools/**', '!build/**', '!.claude/**', '!*.md', '!*.bat', '!tests/**', '!docs/**', '!perf/**'])
    T('installer excludes ' + ex, files.includes(ex));
  T('lib/ still ships (data_backup.js + junctions.js are required at runtime)', !files.some(f => /^!lib/.test(f)));
  T('Settings Lab IPCs gone', !/perf-lab-/.test(mainSrc) && !/perfLab/.test(preloadSrc) && !fs.existsSync(path.join(ROOT, 'perf/native/lab.js')));
  T('display-resolution code gone', !/displayRestore|DISPLAY_STATE|_DISP_CS/.test(mainSrc));
  T('Python engine fallback gone from the app', !/nativePerfEnabled|perf-engine\.exe'|msfs_perf_logger\.py'\)/.test(mainSrc));
  T('port-watch tool gone', !fs.existsSync(path.join(ROOT, 'tools/port-watch')));
  T('legacy folder migration gone', !/LEGACY_USER_DATA|dean_msfs_v4\.json'\)/.test(mainSrc));
}

console.log('\n7. archived (gzipped) flights still readable by the report rebuild:');
{
  const RC = require(path.join(ROOT, 'perf/native/report_charts.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-gz-'));
  try {
    const csv = 'TimeInMs,MsBetweenPresents\n0,16.6\n16.6,16.7\n33.3,33.4\n';
    const p = path.join(dir, 'frametimes.csv');
    fs.writeFileSync(p + '.gz', require('zlib').gzipSync(csv));
    T('raw gone, .gz there → rawCsvExists', RC.rawCsvExists(p) && !fs.existsSync(p));
    T('readRawCsv returns the original text', RC.readRawCsv(p) === csv);
    T('readChronological reads frames from the .gz', RC.readChronological(p).ft.length === 3);
    fs.writeFileSync(p, csv.replace('33.4', '99.9'));
    T('a raw file, when present, wins over the .gz', RC.readRawCsv(p).includes('99.9'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // Dean's REAL archived flights: pick one that is .gz-only and read it end to end
  const S = path.join(X.APP_DATA, 'Sessions'); let pick = null;
  try {
    for (const day of fs.readdirSync(S).sort()) { const d = path.join(S, day); if (!fs.statSync(d).isDirectory()) continue;
      for (const f of fs.readdirSync(d)) { const g = path.join(d, f);
        if (fs.existsSync(path.join(g, 'frametimes.csv.gz')) && !fs.existsSync(path.join(g, 'frametimes.csv'))) { pick = g; break; } }
      if (pick) break; }
  } catch (_) {}
  if (pick) {
    const r = RC.readChronological(path.join(pick, 'frametimes.csv'));
    T('REAL archived flight ' + path.relative(S, pick) + ' reads ' + r.ft.length + ' frames', r.ft.length > 10000);
  } else console.log('  skip (no archived flight on this machine)');
}

process.exit(T.done() ? 1 : 0);
