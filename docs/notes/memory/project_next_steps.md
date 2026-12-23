---
name: project-next-steps
description: Current state and next steps for the MSFS Route Finder / ABRP app
metadata:
  node_type: memory
  type: project
  modified: 2026-12-22T06:47:53.225Z
  originSessionId: 1bd1dbeb-9d53-4a2d-9d34-44cfadeeeadf
---

> Keep this file CURRENT-STATE only. Full history lives in the roadmap plan
> `imperative-drifting-rain.md` + git log. Rewritten 2026-12-19 (it had drifted to v6.19.0/August).

## CURRENT: v6.45.0 built 2026-12-22, awaiting release.bat (sunrise / sunset / golden-hour tags)

v6.45.0 = light at takeoff/landing (Dean asked 2026-12-22; he flies on LIVE sim time mostly):
- perf/native/sun.js: sun height (low-precision solar formula), bands -6..+6 rising = sunrise, setting =
  sunset ("golden hour" = either), < -6 night, > +6 day. Takeoff/landing from telemetry phase column;
  airports from airport_db.json; index entry `sun` {dep, arr, *_elev, basis pc|sim, approx}.
- Capture reads the sim's ZULU clock (own SimConnect def id 4) -> settings.sim_clock_offset_s; > 15 min
  off the PC clock = sim time used (basis 'sim'). NOT yet seen on a live flight.
- Launch backfill tagged 145/146 flights in a copy (32 touch golden hour). REPORT_V 'sun-v1' (every report
  regenerates once), DASH_V 3. Dashboard: Light column + filter; report: Light chip.
- Plan a Flight: sorts "Sunrise or sunset, either end" / "Sunrise departure" / "Sunset arrival" (takeoff = now + 30 min; Dean wants to pick a specific end OR see all) + match count + "Sunrise dep / Sunset arr" (WORDS: the emoji were indistinguishable, Dean 2026-12-22)
  marker. index.html holds a COPY of the sun math; tests/test_v6450_sun.js checks they agree.
- Sidebar sideways scrollbar: the Plan a Flight badge hit 4 digits; .sb-nav overflow-x hidden + "1.3k".

### v6.44.0 released + verified 2026-12-22 (installed app backs up normally; new files reached D:)

v6.44.0 = Backup & Restore ready for a clean Windows reinstall (Dean is preparing one):
- ONE list (lib/data_backup.js MANIFEST) drives backup, restore, pre-restore copy, Setup export. Adds
  sim_profiles, gsx_ledger/removed/parked, inbox\, overlay/window pos. Libraries + GSX profiles stay OUT
  (**Why:** his pc-rebuild kit copies Documents\MSFS + %APPDATA%\Virtuali\GSX\MSFS to D: weekly).
- backupData refuses a profile that looks new next to the backup ("Restore first", CLI exit 3), with a
  confirmed "Back up anyway"; replaced settings files kept in D:\...\config\_history (newest 10).
- Restore blocks every save (ipcMain.handle wrapper + writeFileAtomic) then app.relaunch; raw
  frametimes with a byte-identical .gz stay in the backup.
- Startup links card (Rebuild / Turn off); library missing = "not restored yet", settings untouched.
- Secrets in config.json stay as is (Dean chose option A). Never print/log them.
- Proven on screen: source AND built win-unpacked app, from an empty temp profile (only backup.dest set).

v6.43.1: Back up NVCP Settings also copies to D: (shared _runDataBackup). v6.43.2: card "Last backup" = press time (config.nvcpLastBackup, file-date fallback).

### v6.43.0 (released + verified 2026-12-20)

v6.43.0 = the 2026-12-19 full audit (bugs / docs / efficiency / declutter), all approved by Dean:
- vPilot auto-start watcher REMOVED. **Why:** Dean said he flies with SayIntentions, not vPilot; the
  watcher ran a hidden PowerShell every 20 s all session (~0.4 s CPU each). **How to apply:** Live mode
  is a manual toggle now; don't propose new VATSIM-only automation unless he asks.
- Capture badge check spawns no process; sim-close watcher is async (no 6 s main-thread blocks).
- lib/junctions.js: broken Community links are detected, removed, replaced (was EEXIST / silently left).
- Airspace data auto-refreshes after 28 days (his cache was from Jul 11).
- SI airline/callsign + Companion App names escaped.
- Installer ships only 10 app files (no CLAUDE.md, .bat, tools, .claude).
- Dead code removed: Settings Lab back end (perf-lab div KEPT — Settings A/B uses it), display-res
  leftover restore, Python engine fallback (msfs_perf_logger.py kept as reference only), tools/port-watch,
  pre-rename config migration.
- Flight logs: backed up to D:\Claude_ABRP_Log BU (verified 145/145), then older raw captures gzipped.
- Tests: tests/test_v6430_audit.js (47 checks, real junctions + real config surfaces); 62 suites pass.

Next: Dean runs .\release.bat; confirm bottom-right shows v6.43.0. See [[abrp-declutter-catalog]].
