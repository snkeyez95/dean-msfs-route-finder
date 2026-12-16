'use strict';
// v6.40.0 (Dean 2026-12-14): (1) switch ONE airport's scenery on/off from the route card, remembered for
// the session so Activate / Launch + Capture leave it off; (2) a flight is tagged "3rd-party scenery"
// only when that scenery was actually linked into Community at recording start (KDCA owned, not used).
const fs = require('fs'), os = require('os'), path = require('path');
const X = require('./lib/extract.js');
const T = X.runner('Scenery per-airport toggle + activation-aware tag (v6.40.0):');
const html = X.html;

// ── engine: sceneryActiveAt against a real temp Community folder ──
const { sceneryActiveAt } = require('../perf/native/capture.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-scn-'));
const comm = path.join(tmp, 'Community'), lib = path.join(tmp, 'lib');
fs.mkdirSync(comm); fs.mkdirSync(path.join(lib, 'kdca-scn'), { recursive: true });
fs.mkdirSync(path.join(lib, 'klas-a'), { recursive: true }); fs.mkdirSync(path.join(lib, 'klas-c'), { recursive: true });
fs.symlinkSync(path.join(lib, 'klas-a'), path.join(comm, 'klas-a'), 'junction');   // KLAS half-linked
const env = JSON.stringify({ community: comm, map: { KDCA: ['kdca-scn'], KLAS: ['klas-a', 'klas-c'] } });
let act = sceneryActiveAt(env);
T('owned but NOT linked → not 3rd-party (the KDCA case)', act('KDCA') === false);
T('partly linked wrapper → not 3rd-party', act('KLAS') === false);
fs.symlinkSync(path.join(lib, 'kdca-scn'), path.join(comm, 'kdca-scn'), 'junction');
fs.symlinkSync(path.join(lib, 'klas-c'), path.join(comm, 'klas-c'), 'junction');
T('linked → 3rd-party', act('KDCA') === true && act('kdca') === true);
T('fully linked wrapper → 3rd-party', act('KLAS') === true);
T('airport not in library → false', act('KBDL') === false);
T('no env (older ABRP) → null, keeps ownership flag', sceneryActiveAt('') === null && sceneryActiveAt('{bad') === null);
fs.rmSync(tmp, { recursive: true, force: true });

// ── main.js wiring ──
const main = fs.readFileSync(path.join(X.ROOT, 'main.js'), 'utf8');
T('main.js passes ABRP_SCENERY_LINKS to the capture', /ABRP_SCENERY_LINKS:\s*JSON\.stringify\(sceneryLinks\(\)\)/.test(main));
const cap = fs.readFileSync(path.join(X.ROOT, 'perf/native/capture.js'), 'utf8');
T('capture overrides dep/arr_scenery from real links', /sceneryActiveAt\(process\.env\.ABRP_SCENERY_LINKS\)/.test(cap));

// ── renderer: real route-card + toggle functions ──
function sandbox(){
  let src = 'let S, window={api:{}};let LOG=[];function RLOG(m){LOG.push(m)}function alert(m){LOG.push("ALERT "+m)}\n'
    + 'function aircraftGroupForType(){return null}function renderRoutes(){}function renderFreeRouteResults(){}function renderTripCard(){}function renderApts(){}function protectRoutePair(){}function gsxToast(){}async function gsxRefresh(){}\n';
  for (const n of ['rowPkgItems', 'rowLinkNames', 'rowLinked', 'sceneryBtnHtml']) src += X.grab(n, html) + '\n';
  for (const n of ['gsxParkFor', 'doActivateScenery', 'doToggleAirport']) src += 'async ' + X.grab(n, html) + '\n';
  src += 'return {set:(s,w)=>{S=s;window.api=w},sceneryBtnHtml,doActivateScenery,doToggleAirport,log:()=>LOG};';
  return new Function(src)();
}
const R = sandbox();
let linked = new Set();
const api = {
  saveConfig(){},
  async gsxPark(){ return { ok:true, moved:[], restored:[] }; },
  async activateScenery(o){ const c = []; o.items.forEach(it => { if (!linked.has(it.name)) { linked.add(it.name); c.push(it.name); } }); return { ok:true, created:c, skipped:[] }; },
  async deactivateScenery(o){ const r = o.folders.filter(n => linked.has(n)); r.forEach(n => linked.delete(n)); return { ok:true, removed:r }; },
};
const mkS = () => ({ cfg:{ communityFolder:'C:/C', activeJunctions:[] }, folderPath:'C:/L',
  allRows:[{ icao:'KDCA', folder:'kdca-scn' }, { icao:'KATL', folder:'katl-scn' }] });
(async () => {
  let S = mkS(); R.set(S, api);
  let h = R.sceneryBtnHtml('KATL', 'KDCA', 'main', 0, '');
  T('card: each owned airport has a "turn on" link before activation', (h.match(/doToggleAirport\(/g) || []).length === 2 && /turn on/.test(h));
  await R.doActivateScenery('KATL', 'KDCA', '');
  T('Activate still links both airports (unchanged)', linked.has('kdca-scn') && linked.has('katl-scn'));
  h = R.sceneryBtnHtml('KATL', 'KDCA', 'main', 0, '');
  T('after Activate: "turn off" per airport, no Activate button', (h.match(/turn off/g) || []).length === 2 && !/doActivateScenery/.test(h));
  await R.doToggleAirport('KDCA', 'off');
  T('turn off KDCA: only KDCA unlinked', !linked.has('kdca-scn') && linked.has('katl-scn'));
  T('turn off KDCA: config junctions updated', !S.cfg.activeJunctions.includes('kdca-scn') && S.cfg.activeJunctions.includes('katl-scn'));
  h = R.sceneryBtnHtml('KATL', 'KDCA', 'main', 0, '');
  T('card says KDCA is off (default airport), offers turn on', /off: default airport/.test(h) && /off · turn on/.test(h));
  T('switched-off airport does not bring back the Activate button', !/doActivateScenery/.test(h));
  T('Remove still offered for what is linked (KATL)', /doDeactivateScenery/.test(h));
  linked.delete('katl-scn'); S.cfg.activeJunctions = [];   // simulate a later Activate on another route touching KDCA
  await R.doActivateScenery('KATL', 'KDCA', '');
  T('Activate leaves a switched-off airport off', !linked.has('kdca-scn') && linked.has('katl-scn'));
  await R.doToggleAirport('KDCA', 'on');
  T('turn on KDCA: linked again and no longer remembered as off', linked.has('kdca-scn') && !S.sceneryOff.has('KDCA'));
  // wrapper airport toggles all its inner packages
  S = mkS(); S.allRows.push({ icao:'KLAS', folder:'KLAS FlyTampa', pkgs:['klas-air', 'klas-city'] }); R.set(S, api); linked = new Set();
  await R.doToggleAirport('KLAS', 'on');
  T('wrapper: turn on links every inner package', linked.has('klas-air') && linked.has('klas-city'));
  await R.doToggleAirport('KLAS', 'off');
  T('wrapper: turn off unlinks every inner package', !linked.has('klas-air') && !linked.has('klas-city'));
  // Launch + Capture warning skips switched-off airports
  const lac = X.grab('launchAndCapture', html);
  T('Launch + Capture warning ignores airports you switched off', /skipOff\.has\(x\.icao\)/.test(lac));
  // index.html parses
  { let bad=null; for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) { try { new Function(m[1]); } catch (e) { bad=e.message; } } T('index.html scripts parse', !bad, bad); }
  process.exit(T.done() ? 1 : 0);
})();
