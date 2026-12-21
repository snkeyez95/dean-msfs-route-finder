---
name: scenery-cleanup-2026-12-21
description: 33 least-used scenery airports permanently deleted 2026-12-21 (109 GB freed); their GSX profiles parked in MSFS_backup
metadata:
  node_type: memory
  type: project
  originSessionId: 1bd1dbeb-9d53-4a2d-9d34-44cfadeeeadf
  modified: 2026-12-21T22:38:56.002Z
---

On 2026-12-21 Dean approved deleting tiers 1+2 of a usage ranking (flights since Jun 13 + last 53 SimBriefs +
active trip plan). 33 folders removed from Documents\MSFS\Scenery (permanent, not Recycle Bin); C: free went
352 → 464 GB. 53 airports remain.

Tier 1 (never flown/planned): EGLC EETN EGGP KHPN KPAE KRSW KMSY KHVN KRNT KBFM KBHM EGKA KEGE LGST EPSC KMEM
KRVS EPBY EPLB KDTS LIRQ SBGR. Tier 2 (one flight, none since Sep 17): EPWA EDDL EPKT EBBR MPTO KFLL KPWK KTEB
LFML MMMX SAEZ.

Kept on purpose: KHOU (on the Southwest trip plan), KASE (10.8 GB, 2 flights), CYYC (offered as tier 3, declined).

GSX: 22 profiles / 50 files moved via gsx_profiles.moveToBackup to %APPDATA%\Virtuali\GSX\MSFS_backup and
recorded in ABRP's gsx_removed.json. **How to apply:** if Dean reinstalls one of these airports, its GSX
profile can come back from MSFS_backup; remove its names from gsx_removed.json or ABRP won't auto-install the
bundled profile.
