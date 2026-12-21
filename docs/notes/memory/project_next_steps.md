---
name: project-next-steps
description: Current state and next steps for the MSFS Route Finder / ABRP app
metadata:
  node_type: memory
  type: project
  modified: 2026-12-20T05:09:01.375Z
  originSessionId: 1bd1dbeb-9d53-4a2d-9d34-44cfadeeeadf
---

> Keep this file CURRENT-STATE only. Full history lives in the roadmap plan
> `imperative-drifting-rain.md` + git log. Rewritten 2026-12-19 (it had drifted to v6.19.0/August).

## CURRENT: v6.43.1 built + pushed 2026-12-21 — awaiting release.bat (installed = 6.43.0, verified by Dean)

v6.43.1: Back up NVCP Settings now also copies to D: (shared _runDataBackup). Open pre-existing nit: card stamp shows the NVIDIA file date, not press time.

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
