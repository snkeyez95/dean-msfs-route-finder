'use strict';
// v6.43.1 — "Back up NVCP Settings" also runs the normal D: backup, so new NVIDIA files reach the backup
// folder at once (Dean 2026-12-21: pressing "Back up now" first and the NVIDIA button second left D:
// with the OLD NVIDIA copy). Real files, real robocopy, in throwaway folders; card text from the REAL
// index.html function.
const fs = require('fs'), path = require('path'), os = require('os');
const X = require('./lib/extract.js');
const T = X.runner();
const ROOT = path.resolve(__dirname, '..');
const DB = require(path.join(ROOT, 'lib', 'data_backup.js'));
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');

console.log('1. the backup carries a REPLACED NVIDIA file to the backup folder (additive):');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-nvcp-'));
  try {
    const app = path.join(tmp, 'app'), dest = path.join(tmp, 'D');
    const nv = path.join(app, 'nvidia_settings_backup'), dnv = path.join(dest, 'config', 'nvidia_settings_backup');
    fs.mkdirSync(nv, { recursive: true }); fs.mkdirSync(dest);
    fs.writeFileSync(path.join(nv, 'nvdrsdb0.bin'), Buffer.from('OLD-SETTINGS-0'));
    fs.writeFileSync(path.join(nv, 'nvdrsdb1.bin'), Buffer.from('OLD-SETTINGS-1'));
    const old = new Date(Date.now() - 86400000); for (const f of ['nvdrsdb0.bin', 'nvdrsdb1.bin']) fs.utimesSync(path.join(nv, f), old, old);
    T('first "Back up now" copies the old NVIDIA files', DB.backupData(app, dest).ok && fs.readFileSync(path.join(dnv, 'nvdrsdb0.bin'), 'utf8') === 'OLD-SETTINGS-0');
    fs.writeFileSync(path.join(dnv, 'only-on-D.txt'), 'keep me');
    // what the NVIDIA button does: archive the old pair, copy a new pair in
    for (const f of ['nvdrsdb0', 'nvdrsdb1']) fs.renameSync(path.join(nv, f + '.bin'), path.join(nv, f + '_2026-12-21_1400.bin'));
    fs.writeFileSync(path.join(nv, 'nvdrsdb0.bin'), Buffer.from('NEW-SETTINGS-0-longer'));
    fs.writeFileSync(path.join(nv, 'nvdrsdb1.bin'), Buffer.from('NEW-SETTINGS-1-longer'));
    const r = DB.backupData(app, dest);
    T('second run succeeds', r.ok, JSON.stringify(r.errors || r.error));
    for (const f of ['nvdrsdb0.bin', 'nvdrsdb1.bin'])
      T('D: ' + f + ' is byte-identical to the new one', Buffer.compare(fs.readFileSync(path.join(nv, f)), fs.readFileSync(path.join(dnv, f))) === 0);
    T('the archived old pair reaches D: too', fs.existsSync(path.join(dnv, 'nvdrsdb0_2026-12-21_1400.bin')) && fs.existsSync(path.join(dnv, 'nvdrsdb1_2026-12-21_1400.bin')));
    T('nothing on D: was deleted', fs.readFileSync(path.join(dnv, 'only-on-D.txt'), 'utf8') === 'keep me');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

console.log('\n2. backup folder missing → flagged, never created:');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abrp-nvcp-'));
  try {
    const app = path.join(tmp, 'app'); fs.mkdirSync(path.join(app, 'nvidia_settings_backup'), { recursive: true });
    const gone = path.join(tmp, 'unplugged-drive');
    const r = DB.backupData(app, gone);
    T('result says unreachable', !r.ok && r.unreachable === true);
    T('the folder was NOT created', !fs.existsSync(gone));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

console.log('\n3. wiring in main.js:');
{
  const nv = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('nvcp-backup'"), mainSrc.indexOf("ipcMain.handle('nvcp-restore'"));
  T('NVIDIA backup runs the shared backup AFTER the files are saved', nv.indexOf('_runDataBackup()') > nv.indexOf('fs.copyFileSync(path.join(NVCP_DRS,f)'));
  T('…inside its own try, so D: can never fail the NVIDIA backup', /try \{\s*const r = _runDataBackup\(\);[\s\S]*?\} catch\(e\)\{ copy = /.test(nv) && /return \{ ok:true, dir, archived, copy[,}\s]/.test(nv));
  T('"Back up now" uses the same function', /ipcMain\.handle\('data-backup-run', \(_, opts\) => \{\s*try \{ return _runDataBackup\(opts\); \}/.test(mainSrc));
  T('the shared run still waits during a capture + records "last backed up"', /function _runDataBackup\(opts\)\{[\s\S]*?isCaptureRunning\(\)[\s\S]*?_backupRemember\(res\)/.test(mainSrc));
}

console.log('\n4. SURFACE — the line under the NVIDIA card (real index.html function):');
{
  const fn = new Function(X.grab('esc') + '\n' + X.grab('nvcpResultHtml') + '\nreturn nvcpResultHtml;')();
  const ok = fn({ ok: true, archived: '2026-12-21_1400', copy: { copied: true } });
  T('copied → "Backed up and copied to D:"', /&#10003; Backed up and copied to D:/.test(ok) && /previous backup archived/.test(ok), ok);
  const un = fn({ ok: true, copy: { copied: false, reason: 'unreachable' } });
  T('no D: → "Saved on this PC; not yet copied to D: (backup folder not found)"', /Saved on this PC.*not yet copied to D:.*\(backup folder not found\)/.test(un), un);
  T('…marked with ⚠ as well as colour', /&#9888;/.test(un));
  const cap = fn({ ok: true, copy: { copied: false, reason: 'capture' } });
  T('capture running → says it copies after the flight', /not yet copied to D:.*capture is running/.test(cap));
  const err = fn({ ok: true, copy: { copied: false, reason: 'error', error: '<x>' } });
  T('other copy error → shown, escaped', /copy failed: &lt;x&gt;/.test(err));
  T('NVIDIA backup itself failed → "Backup failed"', /Backup failed: Access denied/.test(fn({ ok: false, error: 'Access denied' })));
}

console.log('\n5. v6.43.2 — "Last backup" = when the button was pressed:');
{
  const st = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('nvcp-status'"), mainSrc.indexOf("ipcMain.handle('nvcp-backup'"));
  T('status prefers the recorded press time, falls back to the file date', /ts: pressed \|\| fs\.statSync\(f0\)\.mtime\.toISOString\(\)/.test(st) && /\.nvcpLastBackup \|\| null/.test(st));
  const nv = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('nvcp-backup'"), mainSrc.indexOf("ipcMain.handle('nvcp-restore'"));
  T('press time saved to settings only after the files copied', nv.indexOf('c.nvcpLastBackup = pressedAt') > nv.indexOf('fs.copyFileSync(path.join(NVCP_DRS,f)'));
  T('…and handed back to the screen', /return \{ ok:true, dir, archived, copy, pressedAt \}/.test(nv));
  T('the screen keeps its own settings copy in step (no stale overwrite on its next save)', /S\.cfg\.nvcpLastBackup=r\.pressedAt/.test(X.grab('nvcpBackup')));
}

process.exit(T.done() ? 1 : 0);
