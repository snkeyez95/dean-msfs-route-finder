'use strict';
// v6.41.0 (Dean 2026-12-15): turning an airport's 3rd-party scenery OFF also parks its GSX profile, and
// turning it back on (route card, My Airports tick, or the next ABRP launch) restores it. Trigger: the
// sim froze mid-GSX-pushback at default KBOS with the FlyTampa KBOS profile still active.
// Synthetic cases run in a throwaway temp folder; the real-data check is READ-ONLY (nothing moved).
const fs = require('fs'), os = require('os'), path = require('path');
const X = require('./lib/extract.js');
const G = require(path.join(X.ROOT, 'gsx_profiles.js'));
const T = X.runner('GSX profile follows the scenery toggle (v6.41.0):');
const html = X.html;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-gsxpark-'));
const gdir = path.join(tmp, 'GSX', 'MSFS'); const parked = path.join(tmp, 'parked.json');
const mk = (rel, txt) => { const p = path.join(gdir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); return p; };
mk('kbos-flytampa-rwprofiles.ini', 'INI-KBOS'); mk('kbos-flytampa-rwprofiles.py', 'PY-KBOS');
mk('sub/kbos-extra.ini', 'INI-KBOS-2'); mk('klas-x.ini', 'INI-KLAS'); mk('kbosx-notkbos.ini', 'NOT');
const has = rel => fs.existsSync(path.join(gdir, rel));

let r = G.parkAirport(gdir, 'kbos', { parkedPath: parked });
T('park: every KBOS .ini/.py moved out (incl. subfolder)', r.ok && r.moved.length === 3 && !has('kbos-flytampa-rwprofiles.ini') && !has('kbos-flytampa-rwprofiles.py') && !has('sub/kbos-extra.ini'), r);
T('park: other airports untouched (KLAS, and "kbosx" is not KBOS)', has('klas-x.ini') && has('kbosx-notkbos.ini'));
T('park: files sit OUTSIDE the GSX tree (GSX reads subfolders)', fs.existsSync(path.join(tmp, 'GSX', 'MSFS_parked', 'KBOS', 'kbos-flytampa-rwprofiles.ini')) && !path.relative(gdir, r.parkDir).match(/^[^.]/));
T('park: recorded in the parked list, not the removed list', G.parkedBases(parked).has('kbos-flytampa-rwprofiles.ini'));
T('park: airport with no profile → ok, nothing moved', G.parkAirport(gdir, 'EGLL', { parkedPath: parked }).moved.length === 0);
T('park: bad ICAO refused', G.parkAirport(gdir, '../x', { parkedPath: parked }).ok === false);

// Scan Now must not reinstall a parked profile from the scenery folder
const scn = path.join(tmp, 'scn'); fs.mkdirSync(scn); fs.writeFileSync(path.join(scn, 'kbos-flytampa-rwprofiles.ini'), 'BUNDLED');
const ps = G.placeSet([path.join(scn, 'kbos-flytampa-rwprofiles.ini')], gdir, { parkedPath: parked, removedPath: path.join(tmp, 'rem.json'), ledgerPath: path.join(tmp, 'led.json') });
T('Scan Now skips a parked profile', ps[0] && ps[0].action === 'skipped-parked' && !has('kbos-flytampa-rwprofiles.ini'), ps);

r = G.restoreParked(gdir, { parkedPath: parked, icao: 'KBOS' });
T('restore: all 3 back in their original places', r.ok && r.restored.length === 3 && has('kbos-flytampa-rwprofiles.ini') && has('sub/kbos-extra.ini'), r);
T('restore: contents byte-identical', fs.readFileSync(path.join(gdir, 'kbos-flytampa-rwprofiles.py'), 'utf8') === 'PY-KBOS');
T('restore: parked list emptied + park folder removed', G.parkedBases(parked).size === 0 && !fs.existsSync(path.join(tmp, 'GSX', 'MSFS_parked', 'KBOS')));

// conflict: a copy came back meanwhile → never overwrite; parked copy goes to the backup folder
G.parkAirport(gdir, 'KLAS', { parkedPath: parked }); mk('klas-x.ini', 'NEWER');
r = G.restoreParked(gdir, { parkedPath: parked });
T('restore-all (launch): conflict keeps the installed file, parked copy to backup', r.conflicts[0] === 'klas-x.ini' && fs.readFileSync(path.join(gdir, 'klas-x.ini'), 'utf8') === 'NEWER'
  && fs.readdirSync(path.join(tmp, 'GSX', 'MSFS_backup')).some(n => /^klas-x\.parked-\d+\.ini$/.test(n)), r);
T('restore with nothing parked → ok, no-op', G.restoreParked(gdir, { parkedPath: parked }).restored.length === 0);
fs.rmSync(tmp, { recursive: true, force: true });

// ── main.js / preload wiring ──
const main = fs.readFileSync(path.join(X.ROOT, 'main.js'), 'utf8'), pre = fs.readFileSync(path.join(X.ROOT, 'preload.js'), 'utf8');
T('IPC gsx-park parks or restores', /ipcMain\.handle\('gsx-park'/.test(main) && /GSXP\.parkAirport/.test(main) && /GSXP\.restoreParked/.test(main));
T('launch restores anything still parked, before the window opens', /whenReady\(\)\.then\(\(\)=>\{ gsxRestoreAllParked\(\); createWindow\(\); \}\)/.test(main));
T('Scan Now install passes the parked list', /parkedPath:GSX_PARKED\(\), via:'scenery'/.test(main));
T('preload exposes gsxPark', /gsxPark:\s*\(o\)\s*=>\s*ipcRenderer\.invoke\('gsx-park'/.test(pre));

// ── renderer: real toggle functions with a stub api ──
function sandbox(){
  let src = 'let S, window={api:{}};let LOG=[],TOAST=[];function RLOG(m){LOG.push(m)}function alert(m){LOG.push("ALERT "+m)}\n'
    + 'function renderRoutes(){}function renderFreeRouteResults(){}function renderTripCard(){}function renderApts(){}function gsxToast(m){TOAST.push(m)}async function gsxRefresh(){}\n';
  for (const n of ['rowPkgItems', 'rowLinkNames']) src += X.grab(n, html) + '\n';
  for (const n of ['gsxParkFor', 'doToggleAirport']) src += 'async ' + X.grab(n, html) + '\n';
  src += 'return {set:(s,w)=>{S=s;window.api=w},gsxParkFor,doToggleAirport,toasts:()=>TOAST};';
  return new Function(src)();
}
const R = sandbox();
(async () => {
  let calls = [], fail = false;
  const api = { saveConfig(){},
    async deactivateScenery(o){ return fail ? { ok:false, error:'locked' } : { ok:true, removed:o.folders }; },
    async activateScenery(o){ return { ok:true, created:o.items.map(i => i.name), skipped:[] }; },
    async gsxPark(o){ calls.push(o); return o.park ? { ok:true, moved:['kbos-flytampa-rwprofiles.ini'] } : { ok:true, restored:['kbos-flytampa-rwprofiles.ini'] }; } };
  const S = { cfg:{ communityFolder:'C:/C', activeJunctions:['flytampa-kbos'], gsxFolder:'' }, folderPath:'C:/L', allRows:[{ icao:'KBOS', folder:'flytampa-kbos' }] };
  R.set(S, api);
  await R.doToggleAirport('KBOS', 'off');
  T('turn off → GSX profile parked for that airport', calls.length === 1 && calls[0].icao === 'KBOS' && calls[0].park === true);
  T('turn off → toast tells you GSX uses its default data', R.toasts().some(m => /KBOS parked/.test(m)));
  await R.doToggleAirport('KBOS', 'on');
  T('turn on → GSX profile restored', calls.length === 2 && calls[1].park === false);
  calls = []; fail = true; await R.doToggleAirport('KBOS', 'off');
  T('scenery unlink failed → GSX profile left alone', calls.length === 0);
  const togA = X.grab('togA', html);
  T('My Airports tick restores a switched-off airport\'s profile', /S\.sceneryOff\.has\(icao\)\)\{S\.sceneryOff\.delete\(icao\);gsxParkFor\(icao,false\);\}/.test(togA));

  // ── real data, READ-ONLY: which files would parking Dean's KBOS pick? ──
  const real = path.join(process.env.APPDATA || '', 'Virtuali', 'GSX', 'MSFS');
  if (fs.existsSync(real)) {
    const pick = []; (function rec(d, n){ if (n > 4) return; for (const e of fs.readdirSync(d, { withFileTypes:true })) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p, n + 1); else if (/\.(ini|py)$/i.test(e.name) && G.icaoOf(e.name) === 'KBOS') pick.push(e.name); } })(real, 0);
    T('real GSX folder: KBOS park would take exactly the FlyTampa profile pair', pick.sort().join(',') === 'kbos-flytampa-rwprofiles.ini,kbos-flytampa-rwprofiles.py', pick);
  }
  { let bad=null; for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) { try { new Function(m[1]); } catch (e) { bad=e.message; } } T('index.html scripts parse', !bad, bad); }
  process.exit(T.done() ? 1 : 0);
})();
