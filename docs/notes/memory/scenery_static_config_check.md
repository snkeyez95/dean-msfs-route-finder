---
name: scenery_static_config_check
description: "How to run Dean's per-airport 'static aircraft + settings' scenery check (recurring request)"
metadata: 
  node_type: memory
  type: reference
  originSessionId: 169a96fe-eac5-4a96-b021-e23e74773bc5
  modified: 2026-11-15T02:19:12.401Z
---

Dean periodically asks to "check for static aircraft and other settings" on his newest/updated
payware airports (scenery folder: C:\Users\MultiBotPC\Documents\MSFS\Scenery). The recipe:

**Match ICAO → folder** (dev-prefixed, e.g. inibuilds-airport-kord-chicago, flytampa-airport-lgav-athens).

**Per airport, read:**
- `manifest.json` → `package_version` + `release_notes` = the ONLY real "did it update?" signal.
  Some devs (FlyTampa, MK-Studios) bake dated changelogs; iniBuilds/DRS often leave them blank.
  MSFS keeps NO scenery update log; `ContentInfo/*/ContentHistory.json` is just a content list
  (revision 1), NOT a version history. On-disk mtime is unreliable (a batch install stamps them all
  the same day). So: compare package_version to the dev's latest release to know if it's current.
- **iniBuilds airports ship `scenery_config.json`** with a `configurable_options` array — each option
  has name, `perf` (low/medium/high), `defaults_to`, and toggles by RENAMING a BGL (.bgl ↔
  .bgl.disabled). THIS is the static-aircraft/clutter/GSE/people toggle set. (KJFK has a real
  "Static Aircraft" perf=medium option; KORD's are all cosmetic low-perf.)
- Other devs (FlyTampa, MK-Studios, DRS/Aerosoft) usually BAKE statics into the scene BGL or into
  Scenarii/*.spb world-scripts (MK-Studios calls parked planes "Civilian_*") — no clean user toggle.
- DRS/Aerosoft airports may ship TWO VDGS variants (Aerosoft VDGS vs GSX VDGS folders) — pick the one
  matching the user's setup (GSX if they run GSX). Dean = GSX editions: the Aerosoft VDGS app
  (Community\aerosoft-vdgs-driver) is NOT installed (checked 2026-11-14). Since v6.28.1 ABRP's GSX
  scan skips "Aerosoft VDGS" folders when the package also has a "GSX VDGS" folder. 2026-11-14 the
  AS-VDGS GSX profiles for EDDB/EDDM/LIMC + 4 old `_airport_` dupes went to
  %APPDATA%\Virtuali\GSX\MSFS_cleanup_2026-11-14 (backup, nothing deleted).
  v6.29.0 (built 2026-11-14): version-aware placement (notes = vX inside the .ini), install record
  USER_DATA\gsx_ledger.json, removed list gsx_removed.json (Scan Now never reinstalls), Maintenance →
  GSX Profile Check, non-package library folders ignored, GSX downloads dropped on the SCENERY box get
  routed to GSX. Dean once dropped 6 flightsim.to downloads on the scenery box (they became fake
  airports) — the GSX drop box is Settings → GSX Pro. Code: gsx_profiles.js.

**VERIFY against https://sceneryaddons.org** — Dean's preferred source. Its front page lists each
addon's LATEST version (compare to installed package_version to confirm current) and each airport's
product page lists the removable-content options WITH performance ratings (low/medium). Verified
2026-07-20 that the site's option list matches the local scenery_config.json exactly.

**Flipping method (CORRECTED — verified 2026-07-20):** iniBuilds provides these as MANUAL .bgl renames
(x.bgl → x.bgl.disabled), NOT an iniManager configurator (the site states "configuration requires
manual file renaming"). Rename alone is the supported path; if MSFS 2024 nags about a content
mismatch, layout.json can be rebuilt. NEVER edit payware packages without Dean's explicit go
(outside the project folder; his safety rule). KJFK medium-impact removables = Static Aircraft
(kjfk-scene-statics.bgl), General Clutter (kjfk-scene-gen_clutter.bgl), GSE, 3D People.

**Why it matters for Dean:** 12GB VRAM, arrival-taxi is his VRAM-peak phase; disabling Static Aircraft
at big hubs (esp. if flying AI/online traffic, which makes scenery statics redundant) is a real VRAM
lever. See [[dean_colorblind]] is unrelated; relevant perf context in the roadmap AutoFPS notes.

**2026-11-14 per-airport disabled objects (Dean's rule: static aircraft + only items GSX Pro replaces). Scenery updates REVERT these — reapply after any update (Dean said: no ABRP feature for now):**
- KDFW 1.0.4: statics, gse, gse_extra (inibuilds-scene\kdfw-scene-*.bgl)
- KJFK 1.1.1: statics, gse, gse-tugstows (tugs added 2026-12-12; gse-cargo + gse-snow kept ON, GSX does not replace them)
- KORD 1.0.4 (re-applied 2026-12-12 after the 1.0.3→1.0.4 update reverted it): vdgs, gse (VDGS off because GSX Pro drives its own docking guidance)
- KPSP 1.1.1: statics, gse
- EGLL 1.1.1: GSE + GSE-Extra (no static-aircraft option exists); T1 + T4 swapped to LowDetail (HD textures KEPT by Dean's choice — SD is the next lever if Heathrow VRAM stays tight)
- LEIB 1.0.3: gse · LOWI 1.0.3: gse
- KLAX 1.0.4 (added 2026-11-21): statics, GSE-general (Sceneryirport-klax-losangeles\klax-scene\klax-scene-statics.bgl / klax-scene-GSE-general.bgl → .disabled). KLVB Venice Beach is now INSIDE the KLAX package (its separate folder is gone); Hooper heliport too.
- EGKK 1.2.1 (added 2026-12-12): GSE general + GSE trolleys/dollies (inibuilds-scene\egkk-scene-gse / egkk-scene-trolleys .bgl → .disabled). No static-aircraft option. North runway BGL disabled = default (south runway active), leave.
- KATL 1.5.0 Orbx (added 2026-12-12): animated GSE, static ramp personnel+GSE, walking ramp agents (Scenery\katl\placement\placement_car_gse_anim / placement_full_gse_rampguy_static / placement_rampguy_walking .bgl → .bgl.off). Orbx uses .off not .disabled; the readme lists *_flatten.bgl names but v1.5.0 files have no _flatten. Kept ON: passengers, static cars, ATL100 canopy lights, base pack. No static-aircraft option.
- KLAS: now GlideSlope 1.5.7 (FlyTampa removed 2026-12-12); NO user toggles: everything incl. its custom ground vehicles is baked into one KLAS_SCN.bgl, so nothing to disable; no GSX profile exists for it (FlyTampa profile moved to Virtuali\GSX\MSFS_backup).
- KMIA 1.0.3 (MK-Studios) + KBOS 2.1.0 (FlyTampa), checked 2026-12-12: NO toggles, everything baked into one scene BGL (mk_kmia_scene.bgl / bos_build.bgl); nothing to disable.
- KBFM 1.1.0 (Drzewiecki): nothing; unlisted KBFM_Static.BGL untouched (unknown contents)
Medium items without a GSX substitute (clutter, people) stay ON. Source note: Dean uses sceneryaddons.org only as a readme reference (keeps the iniBuilds installer uninstalled).
