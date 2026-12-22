'use strict';
// Backup + restore for the ONLY ABRP data git can't hold: flight logs, settings, route database.
// Shared by the app (Maintenance tab, via main.js IPCs) and the CLI (tools/backup-data.js), so the
// two can never drift apart.
//
// GROUND RULES, enforced here rather than trusted to callers:
//   * A BACKUP only ever READS your live data. Never /MOV, never /MIR, nothing writes to %APPDATA%.
//   * Backups never delete a flight or a current file. If the Archive tool later gzips a flight, the
//     backup simply keeps both. The one thing pruned is config\_history, which keeps the last 10
//     replaced versions of the settings files (v6.44.0, Dean's rule).
//   * A BACKUP REFUSES to run from a profile that looks new next to the backup (v6.44.0): on a fresh
//     Windows, a "Back up now" (or the after-flight / weekly backup) before Restore would otherwise copy
//     an empty config.json over the good one. It changes nothing and says "Restore first".
//   * A RESTORE never deletes a flight that isn't in the backup, and always saves your current
//     settings to a pre-restore copy first, so a misclick is undoable.
//   * Both refuse to create the backup folder. If it's missing, the drive is probably unplugged —
//     silently making a new empty folder on C: would look like success and back up nothing.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const zlib = require('zlib');

const DEFAULT_DEST = 'D:\\Claude_ABRP_Log BU';
const HISTORY_KEEP = 10;

// ── THE ONE LIST (v6.44.0) ───────────────────────────────────────────────────
// Backup, restore, the pre-restore safety copy and Setup export/import (main.js) all read THIS list,
// so they can't drift apart again (before v6.44.0 restore had its own hard-coded lists and skipped
// sim_profiles / the GSX files). tests/test_backup_manifest.js fails if a must-keep file is missing or
// if the code starts using a data file nobody has classified below.
const MANIFEST = [
  // Sessions\CapFrameX is a DERIVED, regenerable export — excluded (Dean 2026-07-17).
  { kind:'dir',  name:'Sessions',                 to:'Sessions',                        why:'flight logs — the irreplaceable one', excludeDirs:['CapFrameX'] },
  { kind:'file', name:'config.json',              to:'config/config.json',              why:'settings: scenery library, fleet, SimBrief, quick launch, everything' },
  { kind:'file', name:'routeRegistry.json',       to:'config/routeRegistry.json',       why:'live route database' },
  { kind:'file', name:'routeSnapshot.json',       to:'config/routeSnapshot.json',       why:'the 20,000-route permanent snapshot' },
  { kind:'file', name:'sim_profiles.json',        to:'config/sim_profiles.json',        why:'Sim Profiles: Baseline, ABRP Suggested, Experimental + test history' },
  { kind:'file', name:'sim_profiles.pre-v6.37.json', to:'config/sim_profiles.pre-v6.37.json', why:'pre-v6.37 safety copy of the profiles' },
  { kind:'file', name:'gsx_ledger.json',          to:'config/gsx_ledger.json',          why:'which GSX profiles ABRP installed' },
  { kind:'file', name:'gsx_removed.json',         to:'config/gsx_removed.json',         why:'GSX profiles you removed (stops auto-reinstall)' },
  { kind:'file', name:'gsx_parked.json',          to:'config/gsx_parked.json',          why:'GSX profiles parked with their scenery' },
  { kind:'file', name:'overlay_pos.json',         to:'config/overlay_pos.json',         why:'Live ATC overlay position' },
  { kind:'file', name:'window_state.json',        to:'config/window_state.json',        why:'ABRP window size and position' },
  { kind:'file', name:'lab_state.json',           to:'config/lab_state.json',           why:'old Settings A/B state (kept for history)' },
  { kind:'dir',  name:'nvidia_settings_backup',   to:'config/nvidia_settings_backup',   why:'NVIDIA control-panel backup' },
  { kind:'dir',  name:'usercfg_backups',          to:'config/usercfg_backups',          why:'MSFS UserCfg.opt backups' },
  { kind:'dir',  name:'inbox',                    to:'config/inbox',                    why:'queued Sim Profile tests + imported ones' },
];
const JOBS = MANIFEST;                                                     // old name, kept for callers
const SETTINGS_FILES = MANIFEST.filter(j => j.kind === 'file').map(j => j.name);
// Everything else ABRP writes, and why it is NOT backed up. The manifest test checks every data-file
// name the code uses is in MANIFEST or here.
const NOT_BACKED_UP = {
  'airport_db.json':'rebuilds itself (re-downloads)', 'airspace.json':'rebuilds itself (re-downloads monthly)',
  'community_routes.json':'dev copy; the shared one lives on GitHub', 'dean_msfs_debug.log':'log, fresh each session',
  'native_capture.log':'log', 'msfs_perf_logger.log':'log (old Python engine)', 'capture_status.json':'live capture state',
  'perf_live.json':'live capture state', '_capture_stop':'live capture signal', '_capture_tmp.csv':'capture scratch file',
  '_prep_aircraft.txt':'one-flight hand-off file', 'flight_closed_apps.json':'apps closed for the current flight only',
  'test_plan.json':'unused (old benchmark plan)', 'port_watch':'unused (tool removed 2026-11-10)',
};

function human(bytes){
  const u = ['B','KB','MB','GB','TB']; let i = 0, n = bytes || 0;
  while(n >= 1024 && i < u.length - 1){ n /= 1024; i++; }
  return n.toFixed(n >= 10 || i === 0 ? 0 : 1) + ' ' + u[i];
}
function dirSize(p){
  let total = 0, files = 0;
  const walk = d => { let e; try { e = fs.readdirSync(d, {withFileTypes:true}); } catch(_){ return; }
    for(const f of e){ const q = path.join(d, f.name);
      if(f.isDirectory()) walk(q); else { try { total += fs.statSync(q).size; files++; } catch(_){} } } };
  walk(p); return { bytes: total, files };
}
function sameFile(a, b){
  try { const x = fs.statSync(a), y = fs.statSync(b); return x.size === y.size && Math.abs(x.mtimeMs - y.mtimeMs) < 2000; }
  catch(_){ return false; }
}
function flightDays(sessionsDir){
  try { return fs.readdirSync(sessionsDir).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)); } catch(_){ return []; }
}
function countFlightDays(sessionsDir){ return flightDays(sessionsDir).length; }
function stampNow(){ return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'); }
// robocopy exit codes: 0-7 are SUCCESS (0 nothing to do, 1 copied, 2 extras, 4 mismatched...).
// 8+ is a real failure. A naive status!==0 check calls a perfectly good copy a failure.
function roboCopy(src, dst, timeoutMs, excludeDirs, excludeFiles){
  // /XD excludes subfolders by name (e.g. CapFrameX); /XF excludes files by name.
  const xd = (excludeDirs && excludeDirs.length) ? ['/XD'].concat(excludeDirs) : [];
  const xf = (excludeFiles && excludeFiles.length) ? ['/XF'].concat(excludeFiles) : [];
  const r = cp.spawnSync('robocopy', [src, dst, '/E', '/R:2', '/W:2', '/NFL', '/NDL', '/NP', '/NJH', '/NJS'].concat(xd, xf),
    { encoding:'utf8', windowsHide:true, timeout: timeoutMs || 3600000 });
  const code = r.status == null ? -1 : r.status;
  return { ok: code >= 0 && code < 8, code, changed: code >= 1 && code < 8, err: (r.stderr || '').trim().slice(0, 200) };
}
// The destination must be a real, existing folder that resolves to itself — not a link pointing
// somewhere we were never given permission to touch.
function checkDest(destRoot, { mustExist }){
  if(!destRoot) return { ok:false, error:'no backup folder set' };
  if(!fs.existsSync(destRoot)){
    return mustExist
      ? { ok:false, error:'backup folder not found:\n' + destRoot + '\nIs the drive connected?' }
      : { ok:false, error:'backup folder not found:\n' + destRoot + '\nCreate it (or pick another) and try again — this never creates folders on its own, because an empty new folder would look like a working backup while holding nothing.' };
  }
  try {
    const real = fs.realpathSync(destRoot);
    if(real.toLowerCase() !== path.resolve(destRoot).toLowerCase())
      return { ok:false, error:'the backup folder resolves somewhere unexpected:\n' + destRoot + '  ->  ' + real };
  } catch(e){ return { ok:false, error:'cannot read the backup folder: ' + e.message }; }
  return { ok:true };
}

// ── "IS THIS A NEW PROFILE?" (v6.44.0) ──────────────────────────────────────
// True when the live data looks NEW next to the backup: more than half of the backup's flight days are
// missing here, or the backup has settings and this PC has none. That is a fresh Windows (or a wiped
// profile) that hasn't been restored yet — backing it up would put an empty setup over a good one.
function isNewProfile(appDir, destRoot){
  const bDays = flightDays(path.join(destRoot, 'Sessions'));
  const lDays = new Set(flightDays(path.join(appDir, 'Sessions')));
  const missing = bDays.filter(d => !lDays.has(d)).length;
  const bCfg = fs.existsSync(path.join(destRoot, 'config', 'config.json'));
  const lCfg = fs.existsSync(path.join(appDir, 'config.json'));
  const isNew = (bDays.length > 0 && missing > bDays.length / 2) || (bCfg && !lCfg);
  return { isNew, backupDays: bDays.length, liveDays: lDays.size, missingDays: missing };
}

// ── STATUS — for the Maintenance panel's "where you stand" line ─────────────
function backupStatus(appDir, destRoot){
  const dest = destRoot || DEFAULT_DEST;
  const reachable = fs.existsSync(dest);
  const s = reachable ? dirSize(path.join(dest, 'Sessions')) : { bytes:0, files:0 };
  const live = dirSize(path.join(appDir, 'Sessions'));
  const np = reachable ? isNewProfile(appDir, dest) : { isNew:false };
  return {
    dest, reachable,
    backedUpFlights: reachable ? countFlightDays(path.join(dest, 'Sessions')) : 0,
    liveFlights: countFlightDays(path.join(appDir, 'Sessions')),
    backedUpBytes: s.bytes, backedUpFiles: s.files,
    liveBytes: live.bytes, liveFiles: live.files,
    behind: Math.max(0, live.files - s.files),          // rough "not yet copied" signal for the UI
    humanBackedUp: human(s.bytes), humanLive: human(live.bytes),
    needsRestore: !!np.isNew
  };
}

// Keep the newest HISTORY_KEEP dated folders in config\_history; older ones go.
function pruneHistory(histRoot){
  let dirs; try { dirs = fs.readdirSync(histRoot, {withFileTypes:true}).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch(_){ return; }
  for(const d of dirs.slice(0, Math.max(0, dirs.length - HISTORY_KEEP))){
    try { fs.rmSync(path.join(histRoot, d), { recursive:true, force:true }); } catch(_){}
  }
}

// ── BACKUP — app data -> backup folder. Read-only on the source. ────────────
// opts.force: the deliberate "back up anyway" override for a profile that looks new (the app asks first).
function backupData(appDir, destRoot, log, opts){
  const o = opts || {};
  const dest = destRoot || DEFAULT_DEST;
  const say = log || (() => {});
  const chk = checkDest(dest, { mustExist:false });
  // v6.43.1: `unreachable` lets a caller (the NVIDIA card) say "folder not found" in plain words.
  if(!chk.ok) return { ok:false, error: chk.error, unreachable: !!dest && !fs.existsSync(dest) };
  if(!fs.existsSync(appDir)) return { ok:false, error:'cannot find your ABRP data at ' + appDir };

  const np = isNewProfile(appDir, dest);
  if(np.isNew && !o.force){
    say('STOP   this PC looks new next to the backup (' + np.missingDays + ' of ' + np.backupDays + ' flight days missing here) — nothing changed');
    return { ok:false, needsRestore:true, dest, backupDays: np.backupDays, liveDays: np.liveDays, missingDays: np.missingDays,
      error:'Restore first. This PC has ' + np.liveDays + ' flight day(s); the backup has ' + np.backupDays + ' (' + np.missingDays +
        ' missing here). Backing up now would put this new, mostly empty setup over your good backup, so nothing was changed.' };
  }

  const t0 = Date.now();
  let copied = 0, failed = [], histDir = null;
  const histRoot = path.join(dest, 'config', '_history');
  for(const j of MANIFEST){
    const src = path.join(appDir, j.name);
    const dst = path.join(dest, j.to.replace(/\//g, path.sep));
    if(!fs.existsSync(src)){ say('skip   ' + j.name + ' (not present)'); continue; }
    if(j.kind === 'file'){
      try {
        fs.mkdirSync(path.dirname(dst), { recursive:true });
        if(sameFile(src, dst)){ say('same   ' + j.name); continue; }
        // Keep the version being replaced (v6.44.0): one dated folder per run, newest 10 kept.
        if(fs.existsSync(dst)){
          if(!histDir){ histDir = path.join(histRoot, stampNow()); fs.mkdirSync(histDir, { recursive:true }); }
          const hs = fs.statSync(dst);
          fs.copyFileSync(dst, path.join(histDir, j.name));
          fs.utimesSync(path.join(histDir, j.name), hs.atime, hs.mtime);
        }
        const st = fs.statSync(src);
        fs.copyFileSync(src, dst);
        fs.utimesSync(dst, st.atimeMs / 1000, st.mtimeMs / 1000);
        copied++; say('copied ' + j.name + '  ' + human(st.size));
      } catch(e){ failed.push(j.name + ': ' + e.message); say('FAILED ' + j.name + ': ' + e.message); }
      continue;
    }
    const r = roboCopy(src, dst, null, j.excludeDirs);
    if(!r.ok){ failed.push(j.name + ': robocopy exit ' + r.code + ' ' + r.err); say('FAILED ' + j.name + ' (exit ' + r.code + ')'); }
    else { if(r.changed) copied++; say('ok     ' + j.name + (r.changed ? ' (updated)' : ' (already current)')); }
  }
  if(histDir){ pruneHistory(histRoot); say('kept   previous settings in config\\_history\\' + path.basename(histDir)); }
  writeRestoreNote(dest);
  const total = dirSize(dest);
  return {
    ok: failed.length === 0, errors: failed, dest, forced: !!(np.isNew && o.force),
    changed: copied > 0, seconds: Math.round((Date.now() - t0) / 1000),
    bytes: total.bytes, files: total.files, human: human(total.bytes),
    flights: countFlightDays(path.join(dest, 'Sessions')), historyDir: histDir
  };
}

// ── RAW FLIGHT LOGS THAT NEED NOT COME BACK (v6.44.0) ───────────────────────
// A backup keeps both frametimes.csv and frametimes.csv.gz for flights the Archive tool compressed.
// Restoring both would put ~8 GB of raw files back on C:. A raw is skipped ONLY when the same folder's
// .gz decompresses to exactly the same bytes (verify:true reads both — the real restore does this);
// verify:false (the preview) only compares the .gz's stored size with the raw size. Nothing in the backup is touched either way.
function rawSkipList(backupSessions, verify){
  const skip = [], keep = [];
  const walk = d => {
    let e; try { e = fs.readdirSync(d, {withFileTypes:true}); } catch(_){ return; }
    const names = new Set(e.filter(x => x.isFile()).map(x => x.name));
    if(names.has('frametimes.csv')){
      const raw = path.join(d, 'frametimes.csv'), gz = raw + '.gz';
      let ok = false;
      if(names.has('frametimes.csv.gz')){
        // quick check: the gzip trailer stores the uncompressed size (mod 4 GB) — compare it to the raw size
        if(!verify){ try { const fd = fs.openSync(gz, 'r'), b = Buffer.alloc(4), sz = fs.fstatSync(fd).size; fs.readSync(fd, b, 0, 4, sz - 4); fs.closeSync(fd);
          ok = b.readUInt32LE(0) === (fs.statSync(raw).size % 4294967296); } catch(_){ ok = false; } }
        else { try { ok = zlib.gunzipSync(fs.readFileSync(gz)).equals(fs.readFileSync(raw)); } catch(_){ ok = false; } }
      }
      (ok ? skip : keep).push(raw);
    }
    for(const x of e) if(x.isDirectory()) walk(path.join(d, x.name));
  };
  walk(backupSessions);
  return { skip, keep };
}

// ── RESTORE — backup folder -> app data. The one dangerous direction. ───────
// dryRun:true returns a preview of exactly what would change, for the confirm dialog.
function restoreData(appDir, destRoot, opts){
  const o = opts || {};
  const dest = destRoot || DEFAULT_DEST;
  const chk = checkDest(dest, { mustExist:true });
  if(!chk.ok) return { ok:false, error: chk.error };
  const bSessions = path.join(dest, 'Sessions');
  if(!fs.existsSync(bSessions) && !fs.existsSync(path.join(dest, 'config')))
    return { ok:false, error:'that folder does not look like an ABRP backup (no Sessions or config inside):\n' + dest };
  const fromOf = j => path.join(dest, j.to.replace(/\//g, path.sep));

  // Preview: what lands, what gets written over.
  const quick = fs.existsSync(bSessions) ? rawSkipList(bSessions, false) : { skip:[] };
  const skipQuick = new Set(quick.skip.map(p => p.toLowerCase()));
  const preview = { addFiles:0, overwriteFiles:0, addBytes:0, settingsOverwritten:[], rawSkipped: quick.skip.length,
    flightsInBackup:countFlightDays(bSessions), flightsLive:countFlightDays(path.join(appDir, 'Sessions')) };
  const walkCompare = (from, to) => {
    let e; try { e = fs.readdirSync(from, {withFileTypes:true}); } catch(_){ return; }
    for(const f of e){
      const a = path.join(from, f.name), b = path.join(to, f.name);
      if(f.isDirectory()){ walkCompare(a, b); continue; }
      if(skipQuick.has(a.toLowerCase())) continue;
      let sz = 0; try { sz = fs.statSync(a).size; } catch(_){}
      if(!fs.existsSync(b)){ preview.addFiles++; preview.addBytes += sz; }
      else if(!sameFile(a, b)) preview.overwriteFiles++;
    }
  };
  if(fs.existsSync(bSessions)) walkCompare(bSessions, path.join(appDir, 'Sessions'));
  for(const j of MANIFEST){
    if(j.name === 'Sessions') continue;
    const a = fromOf(j), b = path.join(appDir, j.name);
    if(j.kind === 'dir'){ walkCompare(a, b); continue; }
    if(fs.existsSync(a) && fs.existsSync(b) && !sameFile(a, b)) preview.settingsOverwritten.push(j.name);
    else if(fs.existsSync(a) && !fs.existsSync(b)){ preview.addFiles++; }
  }
  preview.humanAdd = human(preview.addBytes);
  if(o.dryRun) return { ok:true, preview, dest };

  // Do it. Settings first: save the current ones somewhere recoverable BEFORE overwriting.
  const safety = path.join(appDir, '_pre_restore_' + stampNow());
  const saved = [];
  try {
    for(const f of SETTINGS_FILES){
      const cur = path.join(appDir, f);
      if(fs.existsSync(cur)){ fs.mkdirSync(safety, { recursive:true }); fs.copyFileSync(cur, path.join(safety, f)); saved.push(f); }
    }
  } catch(e){ return { ok:false, error:'could not save a pre-restore copy of your current settings, so nothing was changed: ' + e.message }; }

  const failed = [];
  let rawSkipped = 0;
  // Flight logs: additive only. Never deletes a flight that isn't in the backup. Raw frametimes.csv
  // files go separately so the ones with an identical .gz can stay behind.
  if(fs.existsSync(bSessions)){
    const r = roboCopy(bSessions, path.join(appDir, 'Sessions'), null, null, ['frametimes.csv']);
    if(!r.ok) failed.push('Sessions: robocopy exit ' + r.code + ' ' + r.err);
    const raws = rawSkipList(bSessions, true);
    rawSkipped = raws.skip.length;
    for(const a of raws.keep){
      const b = path.join(appDir, 'Sessions', path.relative(bSessions, a));
      try {
        if(sameFile(a, b)) continue;
        fs.mkdirSync(path.dirname(b), { recursive:true });
        const st = fs.statSync(a); fs.copyFileSync(a, b); fs.utimesSync(b, st.atimeMs / 1000, st.mtimeMs / 1000);
      } catch(e){ failed.push(path.relative(bSessions, a) + ': ' + e.message); }
    }
  }
  for(const j of MANIFEST){
    if(j.name === 'Sessions') continue;
    const a = fromOf(j), b = path.join(appDir, j.name);
    if(!fs.existsSync(a)) continue;
    if(j.kind === 'dir'){
      const r = roboCopy(a, b);
      if(!r.ok) failed.push(j.name + ': robocopy exit ' + r.code);
      continue;
    }
    try { const st = fs.statSync(a); fs.copyFileSync(a, b); fs.utimesSync(b, st.atimeMs / 1000, st.mtimeMs / 1000); }
    catch(e){ failed.push(j.name + ': ' + e.message); }
  }
  return {
    ok: failed.length === 0, errors: failed, preview, dest, rawSkipped,
    safetyCopy: saved.length ? safety : null, savedFiles: saved,
    flights: countFlightDays(path.join(appDir, 'Sessions'))
  };
}

// A note in the backup folder so the pile explains itself years from now.
function writeRestoreNote(dest){
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const flights = countFlightDays(path.join(dest, 'Sessions'));
  try {
    fs.writeFileSync(path.join(dest, 'READ ME - how to restore.txt'),
`ABRP BACKUP — what this is and how to get it back
==================================================
Last updated: ${stamp}
Flight-log days backed up: ${flights}

WHAT'S IN HERE
  Sessions\\           Every performance capture (flight logs). Irreplaceable — the only
                       copy outside your C: drive.
  config\\             Settings, route database, Sim Profiles, GSX records, NVIDIA + MSFS
                       config backups, queued tests (inbox).
  config\\_history\\    The last 10 replaced versions of the settings files.

WHAT'S NOT IN HERE (because it doesn't need to be)
  The app, its source, the rules, the roadmap and the tests all live on GitHub:
    https://github.com/snkeyez95/dean-msfs-route-finder
  The installer is under that repo's "Releases".
  Airport + airspace data re-downloads itself on first run.
  Your scenery/aircraft libraries and GSX profiles are NOT in here (the PC rebuild kit keeps them).

HOW TO RESTORE ONTO A FRESH WINDOWS INSTALL
  Easy way:
    1. Install the app from the GitHub Releases page above.
    2. Open it -> Maintenance -> Backup & Restore -> Restore from backup.
       (Until you do, "Back up now" refuses to run, so a new empty setup can't overwrite this one.)
    3. ABRP restarts. Flights, settings, routes and profiles are back.
  Manual way (if the app won't start):
    Sessions\\                   ->  %APPDATA%\\A Better Route Planner\\Sessions\\
    config\\*.json               ->  %APPDATA%\\A Better Route Planner\\
    config\\nvidia_settings_backup\\, config\\usercfg_backups\\, config\\inbox\\
                                ->  %APPDATA%\\A Better Route Planner\\
    (Paste %APPDATA% into the File Explorer address bar to get there.)

TO REFRESH THIS BACKUP
  The app does it automatically after each flight.
  Or: Maintenance -> Backup & Restore -> Back up now.
  Or, without the app: node tools\\backup-data.js  in the project folder.
  (Exit code 3 = "restore first": this PC looks new next to the backup; nothing was changed.)

Nothing here is deleted except old entries in config\\_history (the newest 10 stay), and your live
data on C: is only ever read.
`);
  } catch(_){}
}

module.exports = { backupData, restoreData, backupStatus, backupHuman: human, isNewProfile, rawSkipList,
  DEFAULT_DEST, MANIFEST, JOBS, SETTINGS_FILES, NOT_BACKED_UP, HISTORY_KEEP };
