'use strict';
// v6.44.0 — Backup & Restore made ready for a clean Windows reinstall. Guards:
//   1. ONE shared list: every must-keep file is in it, backup + restore + Setup export all use it, and
//      every data file the code uses is classified (must keep / rebuilds / not needed).
//   2. An EMPTY or NEW profile can never overwrite a good backup: backupData refuses ("Restore first"),
//      the backup stays byte-for-byte unchanged, the CLI exits 3, and only a deliberate force runs.
//      Replaced settings files are kept in config\_history (newest 10).
//   3. A full round trip: synthetic profile -> backup -> restore into an EMPTY profile; every must-keep
//      file compares equal; raw frametimes with an IDENTICAL .gz stay behind; the backup is untouched.
//   4. Restore blocks every save and restarts ABRP (not a window reload).
//   5. Rebuild-links card + the "library not restored yet" rule (real renderer functions, stubbed API).
//   6. Quick launch: a missing app reports "not found" instead of "launched".
// Everything runs in fresh temp folders. The live AppData is only LISTED (names, read-only) in 1d.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), zlib = require('zlib');
const cp = require('child_process');
const X = require('./lib/extract.js');
const T = X.runner();
const html = X.html;
const ROOT = path.resolve(__dirname, '..');
const B = require('../lib/data_backup.js');
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-v6440-'));
const mk = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive:true }); fs.writeFileSync(p, data); };
function hashTree(dir){
  const out = {};
  const walk = d => { let e; try { e = fs.readdirSync(d, { withFileTypes:true }); } catch(_){ return; }
    for(const f of e){ const q = path.join(d, f.name);
      if(f.isDirectory()) walk(q);
      else out[path.relative(dir, q)] = crypto.createHash('sha1').update(fs.readFileSync(q)).digest('hex') + ':' + Math.round(fs.statSync(q).mtimeMs); } };   // date to the millisecond (Windows keeps 100 ns ticks; float rounding differs below 1 µs)
  walk(dir); return out;
}
const sameTree = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MUST_KEEP = ['Sessions','config.json','routeRegistry.json','routeSnapshot.json','sim_profiles.json','gsx_ledger.json',
  'gsx_removed.json','gsx_parked.json','overlay_pos.json','inbox','nvidia_settings_backup','usercfg_backups'];

// A believable profile: N flight days, every manifest item, and three raw/gz cases.
function makeProfile(dir, days){
  for(let i = 0; i < days; i++){
    const day = '2026-0' + (1 + (i % 9)) + '-' + String(10 + i).padStart(2, '0');
    mk(path.join(dir, 'Sessions', day, '1200_TLOD100_OLOD120', 'summary.json'), JSON.stringify({ i }));
  }
  const raw = 'TimeInMs,MsBetweenPresents\n' + Array.from({ length:2000 }, (_, k) => k + ',16.6').join('\n');
  const f1 = path.join(dir, 'Sessions', '2026-01-10', '1200_TLOD100_OLOD120');
  mk(path.join(f1, 'frametimes.csv'), raw); fs.writeFileSync(path.join(f1, 'frametimes.csv.gz'), zlib.gzipSync(raw));     // identical pair
  if(days > 1){
    const f2 = path.join(dir, 'Sessions', '2026-02-11', '1200_TLOD100_OLOD120');
    mk(path.join(f2, 'frametimes.csv'), raw + '\n9999,1'); fs.writeFileSync(path.join(f2, 'frametimes.csv.gz'), zlib.gzipSync(raw)); // NOT identical
  }
  if(days > 2) mk(path.join(dir, 'Sessions', '2026-03-12', '1200_TLOD100_OLOD120', 'frametimes.csv'), raw);              // raw only
  mk(path.join(dir, 'Sessions', 'index.json'), '{"sessions":[]}');
  for(const f of B.SETTINGS_FILES) mk(path.join(dir, f), JSON.stringify({ file:f, setupDone:true }));
  mk(path.join(dir, 'nvidia_settings_backup', 'nvdrsdb0.bin'), 'nv0');
  mk(path.join(dir, 'usercfg_backups', 'UserCfg_1.opt'), 'cfg');
  mk(path.join(dir, 'inbox', 'done', 'test.txt'), 'ABRP-PROFILE v1');
}

console.log('1. one shared list:');
{
  const names = B.MANIFEST.map(j => j.name);
  for(const m of MUST_KEEP) T('must-keep in the list: ' + m, names.includes(m));
  T('Setup export/import uses the shared list', /const SETUP_FILES = require\('\.\/lib\/data_backup\.js'\)\.SETTINGS_FILES;/.test(mainSrc));
  T('restore walks the shared list (no hard-coded file lists left)', /for\(const j of MANIFEST\)/.test(X.grab('restoreData', fs.readFileSync(path.join(ROOT, 'lib/data_backup.js'), 'utf8'))) &&
    !/PRE_RESTORE|\['nvidia_settings_backup', 'usercfg_backups'\]/.test(fs.readFileSync(path.join(ROOT, 'lib/data_backup.js'), 'utf8')));
  T('libraries and GSX profiles stay OUT of ABRP\'s backup', !names.some(n => /Scenery|Aircraft|Virtuali|GSX\\/i.test(n)));
  // 1c: every data-file name the code uses is classified
  const srcs = ['main.js', 'gsx_profiles.js', 'lib/data_backup.js'].concat(fs.readdirSync(path.join(ROOT, 'perf/native')).filter(f => f.endsWith('.js')).map(f => 'perf/native/' + f))
    .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const PER_FLIGHT = new Set(['summary.json','phases_ext.json','autofps_trace.json','frametimes.csv','telemetry.csv','index.json','index.csv','nodata.json','manifest.json']);
  const lits = new Set((srcs.match(/'[A-Za-z_][A-Za-z0-9_.-]*\.(json|txt|log|csv)'/g) || []).map(x => x.slice(1, -1)));
  const unclassified = [...lits].filter(n => !PER_FLIGHT.has(n) && !names.includes(n) && !(n in B.NOT_BACKED_UP) && !/^(package|config_schema)\.json$/.test(n));
  T('every data file the code uses is classified (must keep / rebuilds / not needed)', unclassified.length === 0, unclassified.join(', '));
  // 1d: the LIVE data folder (names only, read-only) has nothing unclassified
  if(fs.existsSync(X.APP_DATA)){
    const ELECTRON = /^(Cache|Code Cache|DawnCache|GPUCache|Local State|Local Storage|Network|Preferences|Session Storage|Shared Dictionary|SharedStorage|blob_storage|Crashpad|DevToolsActivePort|\.updaterId|Session|Shared|Local|TransportSecurity|Trust Tokens.*|Dictionaries|Service Worker|WebStorage|IndexedDB|databases|Cookies.*|Network Persistent State)$/;
    const odd = fs.readdirSync(X.APP_DATA).filter(n => !names.includes(n) && !(n in B.NOT_BACKED_UP) && !ELECTRON.test(n)
      && !/^(_pre_restore_|setup_backup_pre_import_|_defender_|lab_state|.*\.tmp$)/.test(n));
    T('live data folder: every top-level item is classified', odd.length === 0, odd.join(', '));
  }
}

console.log('\n2. an empty or new profile can never overwrite a good backup:');
{
  const good = path.join(TMP, 'good'), dest = path.join(TMP, 'D_backup');
  makeProfile(good, 6); fs.mkdirSync(dest);
  const r0 = B.backupData(good, dest, () => {});
  T('a normal backup works', r0.ok && r0.flights === 6, JSON.stringify(r0.errors));
  const before = hashTree(dest);

  const empty = path.join(TMP, 'empty'); fs.mkdirSync(empty);
  const r1 = B.backupData(empty, dest, () => {});
  T('EMPTY profile: refused with "Restore first"', !r1.ok && r1.needsRestore && /^Restore first/.test(r1.error), r1.error);
  T('EMPTY profile: backup byte-for-byte unchanged', sameTree(before, hashTree(dest)));

  const one = path.join(TMP, 'one'); makeProfile(one, 1);
  fs.writeFileSync(path.join(one, 'config.json'), '{"fresh":true}');
  const r2 = B.backupData(one, dest, () => {});
  T('NEW profile with one flight: refused', !r2.ok && r2.needsRestore, r2.error);
  T('NEW profile with one flight: backup byte-for-byte unchanged', sameTree(before, hashTree(dest)));
  T('status says needsRestore for the new profile', B.backupStatus(one, dest).needsRestore === true && B.backupStatus(good, dest).needsRestore === false);

  // CLI: exit code 3, nothing changed
  const fakeAppData = path.join(TMP, 'appdata'); fs.mkdirSync(path.join(fakeAppData, 'A Better Route Planner'), { recursive:true });
  const cli = cp.spawnSync(process.execPath, [path.join(ROOT, 'tools/backup-data.js'), dest], { env: Object.assign({}, process.env, { APPDATA: fakeAppData }), encoding:'utf8' });
  T('command-line tool exits with code 3 for "restore first"', cli.status === 3, 'exit ' + cli.status + ' ' + (cli.stderr || '').slice(0, 120));
  T('command-line tool changed nothing either', sameTree(before, hashTree(dest)));

  // deliberate override + settings history
  const rf = B.backupData(one, dest, () => {}, { force:true });
  T('deliberate override runs', rf.ok && rf.forced === true);
  const hist = path.join(dest, 'config', '_history');
  const h1 = fs.readdirSync(hist);
  T('the replaced config.json is kept in a dated history folder', h1.length === 1 && JSON.parse(fs.readFileSync(path.join(hist, h1[0], 'config.json'), 'utf8')).setupDone === true);
  T('override never deletes a flight from the backup', B.backupStatus(good, dest).backedUpFlights === 6);
  // history keeps the newest 10
  for(let k = 0; k < 13; k++) fs.mkdirSync(path.join(hist, '2020-01-01-00-00-' + String(k).padStart(2, '0')));
  fs.writeFileSync(path.join(good, 'config.json'), '{"setupDone":true,"v":2}');
  const fut = Date.now() + 5000; fs.utimesSync(path.join(good, 'config.json'), fut / 1000, fut / 1000);
  B.backupData(good, dest, () => {});
  const h2 = fs.readdirSync(hist).sort();
  T('settings history keeps the newest 10 versions (oldest pruned first)', h2.length === 10 && h2.filter(n => !n.startsWith('2020-')).length >= 1 && !h2.includes('2020-01-01-00-00-00'), h2.join(' '));
  T('backupData lives in the shared module, so app + CLI share the guard', /needsRestore/.test(mainSrc + fs.readFileSync(path.join(ROOT, 'tools/backup-data.js'), 'utf8')) && /process\.exit\(3\)/.test(fs.readFileSync(path.join(ROOT, 'tools/backup-data.js'), 'utf8')));
}

console.log('\n3. full round trip into an EMPTY profile:');
{
  const src = path.join(TMP, 'rt_src'), dest = path.join(TMP, 'rt_backup'), fresh = path.join(TMP, 'rt_fresh');
  makeProfile(src, 4); fs.mkdirSync(dest); fs.mkdirSync(fresh);
  const srcHash = hashTree(src);
  T('backup ok', B.backupData(src, dest, () => {}).ok);
  T('backup never changed the source profile', sameTree(srcHash, hashTree(src)));
  const bHash = hashTree(dest);
  const pv = B.restoreData(fresh, dest, { dryRun:true });
  T('preview counts the raw log it will leave behind', pv.ok && pv.preview.rawSkipped === 1, JSON.stringify(pv.preview));
  const rr = B.restoreData(fresh, dest, {});
  T('restore ok', rr.ok, JSON.stringify(rr.errors));
  T('restore never changed the backup', sameTree(bHash, hashTree(dest)));
  const want = hashTree(src), got = hashTree(fresh);
  const skipRaw = path.join('Sessions', '2026-01-10', '1200_TLOD100_OLOD120', 'frametimes.csv');
  const diffs = Object.keys(want).filter(k => k !== skipRaw && want[k] !== got[k]);
  T('every must-keep file came back identical (content + date)', diffs.length === 0, diffs.slice(0, 3).map(k => k + ' ' + want[k] + ' vs ' + got[k]).join(' | '));
  T('raw log with an IDENTICAL .gz stayed in the backup', !fs.existsSync(path.join(fresh, skipRaw)) && fs.existsSync(path.join(fresh, skipRaw + '.gz')) && rr.rawSkipped === 1);
  T('raw log whose .gz does NOT match came back', fs.existsSync(path.join(fresh, 'Sessions', '2026-02-11', '1200_TLOD100_OLOD120', 'frametimes.csv')));
  T('raw log with no .gz came back', fs.existsSync(path.join(fresh, 'Sessions', '2026-03-12', '1200_TLOD100_OLOD120', 'frametimes.csv')));
  T('the restored profile no longer looks new (backups allowed again)', B.isNewProfile(fresh, dest).isNew === false);
  for(const f of ['sim_profiles.json','gsx_ledger.json','gsx_removed.json','gsx_parked.json','overlay_pos.json'])
    T('came back: ' + f, fs.existsSync(path.join(fresh, f)));
  T('came back: inbox\\done\\test.txt', fs.existsSync(path.join(fresh, 'inbox', 'done', 'test.txt')));
}

console.log('\n4. Restore blocks saves and restarts ABRP:');
{
  T('every ipcMain.handle is wrapped before any handler is registered', mainSrc.indexOf('ipcMain.handle = (ch, fn)') > 0 && mainSrc.indexOf('ipcMain.handle = (ch, fn)') < mainSrc.indexOf("ipcMain.handle('browse-folder'"));
  T('writeFileAtomic refuses while restoring', /function writeFileAtomic\(file, data\)\{\s*if \(_restoring\) throw/.test(mainSrc));
  T('restore sets the block, and lifts it only on failure', /_restoring = true;[\s\S]{0,200}restoreData\(USER_DATA[\s\S]{0,120}if \(!res \|\| !res\.ok\) _restoring = false;/.test(mainSrc));
  const ar = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('app-restart'"), mainSrc.indexOf("ipcMain.handle('app-restart'") + 400);
  T('restart = relaunch + exit, skipping the quit-time add-on cleanup', /_cleanupDone = true/.test(ar) && /app\.relaunch\(\); app\.exit\(0\)/.test(ar));
  const ru = 'async ' + X.grab('backupRestoreUi');
  T('the window calls a full restart after Restore (not just a reload)', /window\.api\.appRestart\(\)/.test(ru) && !/^\s*location\.reload\(\);/m.test(ru));
  T('preload exposes appRestart / linksHealth / pathsExist', /appRestart:/.test(preloadSrc) && /linksHealth:/.test(preloadSrc) && /pathsExist:/.test(preloadSrc));
}

console.log('\n5. rebuild-links card + library rule (real renderer functions):');
{
  const esc = new Function(X.grab('esc') + '; return esc;')();
  const fns = [X.grab('rowPkgItems'), X.grab('rowLinkNames'), X.grab('_addonLinkItems'), 'async ' + X.grab('checkAddonLinks'),
    'async ' + X.grab('linksTurnOff'), 'async ' + X.grab('reEnsureAddons')].join('\n');
  function run(S, health, confirmAns){
    const els = {};
    const document = { getElementById: id => (els[id] = els[id] || { innerHTML:'', style:{} }) };
    const calls = { link:0, save:0 };
    const api = {
      linksHealth: async o => health(o),
      linkPackages: async () => { calls.link++; return { ok:true, created:[], skipped:[] }; },
      saveConfig: async () => { calls.save++; },
    };
    const f = new Function('S', 'esc', 'document', 'window', 'RLOG', 'confirm', 'renderApts', 'paintAddons',
      fns + '; return {checkAddonLinks, linksTurnOff, reEnsureAddons};')(S, esc, document, { api }, () => {}, () => confirmAns, () => {}, () => {});
    return { f, els, calls };
  }
  // A: aircraft library NOT restored yet
  const cfgA = { communityFolder:'C:\\Community', aircraftActive:['PMDG 737'], utilActive:[], activeJunctions:[] };
  const SA = { cfg: cfgA, acftGroups:[], utilPkgs:[], acftRootExists:false, utilRootExists:true, allRows:[] };
  const A = run(SA, o => ({ ok:true, communityExists:true, items:o.items.map(i => ({ key:i.key, srcExists:false, link:'none' })) }));
  (async () => {
    await A.f.reEnsureAddons();
    T('library missing: startup auto-link leaves the ON list alone', JSON.stringify(SA.cfg.aircraftActive) === '["PMDG 737"]' && A.calls.link === 0 && A.calls.save === 0);
    await A.f.checkAddonLinks();
    const msg = A.els['links-msg'].innerHTML, btn = A.els['links-btns'].innerHTML;
    T('library missing: card says "library is not restored yet"', /library is not restored yet/.test(msg) && /Settings left as they are/.test(msg), msg);
    T('library missing: no Turn off / Rebuild offered', !/Turn them off|Rebuild/.test(btn), btn);

    // B: library present, links missing (fresh Windows after Restore)
    const SB = { cfg:{ communityFolder:'C:\\Community', aircraftActive:['PMDG 737'], utilActive:['Util1'], activeJunctions:['klas-airport'] },
      folderPath:'C:\\Lib', acftRootExists:true, utilRootExists:true,
      acftGroups:[{ id:'PMDG 737', label:'PMDG 737', packages:[{ name:'pmdg-aircraft-738', abs:'C:\\Acft\\pmdg-aircraft-738' }] }],
      utilPkgs:[{ name:'Util1', abs:'C:\\Util\\Util1' }],
      allRows:[{ icao:'KLAS', folder:'KLAS FlyTampa', pkgs:['klas-airport'] }] };
    let seen = null;
    const Bx = run(SB, o => { seen = o; return { ok:true, communityExists:true, items:o.items.map(i => ({ key:i.key, srcExists:true, link:'none' })) }; }, true);
    const c = await Bx.f.checkAddonLinks();
    const bmsg = Bx.els['links-msg'].innerHTML, bbtn = Bx.els['links-btns'].innerHTML;
    T('links missing: card counts all 3 add-ons', c && c.need.length === 3 && /3 add-ons are switched on but not linked/.test(bmsg), bmsg);
    T('links missing: offers Rebuild links + Turn them off', /Rebuild links/.test(bbtn) && /Turn them off/.test(bbtn));
    T('scenery source path is the wrapper\'s INNER package in the library', seen.items.some(i => i.name === 'klas-airport' && i.src === 'C:\\Lib\\KLAS FlyTampa\\klas-airport'), JSON.stringify(seen.items));
    await Bx.f.linksTurnOff();
    T('Turn them off clears exactly those add-ons and saves', SB.cfg.aircraftActive.length === 0 && SB.cfg.utilActive.length === 0 && SB.cfg.activeJunctions.length === 0 && Bx.calls.save === 1);

    // C: Community folder gone, MSFS detected elsewhere
    const SC = { cfg:{ communityFolder:'C:\\Old\\Community', aircraftActive:['PMDG 737'], utilActive:[], activeJunctions:[] }, acftRootExists:true, utilRootExists:true,
      acftGroups:SB.acftGroups, utilPkgs:[], allRows:[] };
    const Cx = run(SC, o => ({ ok:true, communityExists:false, detected:'C:\\New\\Community', items:o.items.map(i => ({ key:i.key, srcExists:true, link:'none' })) }));
    await Cx.f.checkAddonLinks();
    T('Community path changed: card names the new folder and offers to use it', /Community folder not found/.test(Cx.els['links-msg'].innerHTML) && /C:\\New\\Community/.test(Cx.els['links-msg'].innerHTML) && /Use this folder/.test(Cx.els['links-btns'].innerHTML));

    // D: everything fine -> no card
    const Dx = run(SB.cfg.aircraftActive.push('PMDG 737') && SB, o => ({ ok:true, communityExists:true, items:o.items.map(i => ({ key:i.key, srcExists:true, link:'link' })) }));
    await Dx.f.checkAddonLinks();
    T('all linked: no card', Dx.els['links-banner'].style.display === 'none');

    T('startup runs the check after the add-on scan', /scanAddons\(\)\.then\(checkAddonLinks\)/.test(html));
    T('empty scenery library + saved airports = "not restored yet", list kept', /if\(!res\.folders\.length&&\(S\.cfg\.savedRows\|\|\[\]\)\.length\)\{setScanNote\('Scenery library is empty/.test(html));
    T('main reports whether a library folder exists', /rootExists:false, groups:\[\]/.test(mainSrc) && /rootExists:true, groups\}/.test(mainSrc));

    console.log('\n6. quick launch:');
    const la = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('launch-app'"), mainSrc.indexOf("ipcMain.handle('launch-app'") + 900);
    T('a missing app returns "not found" instead of "launched"', /if \(!appPath \|\| !fs\.existsSync\(appPath\)\)[^\n]*missing:true/.test(la));
    T('a spawn error is logged, never an unhandled crash', /child\.on\('error'/.test(la));
    const els = {}; const document = { getElementById: id => (els[id] = els[id] || { innerHTML:'' }) };
    const S = { cfg:{ quickLaunchApps:[{ name:'Navigraph Charts', path:'C:\\gone\\charts.exe' }, { name:'AutoFPS', path:'C:\\ok\\a.exe' }] }, _qlMissing:new Set(['C:\\gone\\charts.exe']) };
    new Function('S', 'esc', 'document', 'window', X.grab('renderQlAppList') + ';' + X.grab('_paintQlAppList') + '; return renderQlAppList;')(S, esc, document, { api:{} })();
    const q = els['ql-app-list-comp'].innerHTML;
    T('SURFACE quick-launch list: the missing app shows "not found" + Find…', (q.match(/not found/g) || []).length === 1 && /relocateQuickLaunchApp\(0\)/.test(q));

    try { fs.rmSync(TMP, { recursive:true, force:true }); } catch(_){}
    T.done ? T.done() : null;
  })().catch(e => { console.log('  FAIL crashed: ' + e.stack); process.exitCode = 1; });
}
