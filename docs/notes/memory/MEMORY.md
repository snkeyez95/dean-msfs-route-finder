# Memory Index

- [Port-watch — DONE](port_watch_reminder.md) — task uninstalled 2026-11-10; snapshots never named the culprit (burst <2 s); no per-session check

- [Process Lasso SI affinity fence](process_lasso_si_affinity_fence.md) — core map 0–7 MSFS / 8–13 Fenix / 14–15 SI+bg (Fenix fence added 2026-10-23; Defender via ABRP v6.24.0); near-crash 1s climb freezes = SayIntentions + its WebView2 helpers starving the sim's main thread (ProBalance blind to single-core contention); fixed by fencing SayIntentionsAI.exe + msedgewebview2.exe to cores 14-15; validated (climb clean, WebView2 gone from top spikes, SI capped ~100-215ms); Lasso UNLICENSED so verify rule persists

- [UDP port exhaustion](udp_port_exhaustion.md) — Tcpip 4266 lines up with freeze storms (10-27 LIMC, 10-28 LSZH-EDDB ~1 min after); BURST by an in-flight process (ports back to 56 after sim closed, Plex normal) — needs in-flight per-process UDP sampling to name it

- [AutoFPS TLOD band (history)](autofps_tlod_band_250_400.md) — Sep 2026 band 250/400 + reasoning; SUPERSEDED: since Nov 3 his IFR band is 50/200 (cfg + every trace agree) — read the latest trace before quoting it

- [VATSIM/overlay audit 2026-07-16](vatsim_audit_2026-07-16.md) — 4 bugs fixed in v6.12.8 (NY_CTR segment loss, graze chime storm, tier/next-up, stray grey dot); 3 low suspects logged; harnesses in scratchpad

- [Project State](project_next_steps.md) — CURRENT: v6.43.0 audit release built 2026-12-19, awaiting release.bat; Dean flies SayIntentions (vPilot auto-start removed)
- [Response style](feedback_response_style.md) — keep replies brief + on-point but still detailed/explicit, plain English for a non-coder; lead with the answer, cut preamble/recaps
- [Model selection by task](model_selection_by_task.md) — STANDING RULE: state the best model up front before executing substantive work (Opus design/careful-code, Sonnet routine-code/chat, Haiku simple Q&A); /model switches take effect next turn (plan-with-Fable→/model opus→accept→executes on Opus); /clear+/compact save more than model choice in long sessions
- [Map & Release Rules](feedback_map_and_release.md) — never change H/viewBox coords; same-version bug; always say release.bat not update.bat
- [Fresh Routes removal timing](fresh_routes_removal_timing.md) — filter-fix v5.9.19 holds, BUT pruneRegistry deleted an actively-planned route mid-session (proven 2026-07-02) -> fix = prune-exempt recent SimBrief pairs + clickable Recent Routes w/ snapshot fallback (roadmap B1)
- [Add to-dos to roadmap](add_todos_to_roadmap.md) — proactively log every small to-do/bug/idea into the roadmap plan file as it comes up
- [PowerShell 5.1 not 7](powershell_51_not_7.md) — ABRP spawns PS 5.1; validate PS logic in powershell.exe, keep data handling in Node (the bug that cost 3 reopen rounds)
- [Validate before shipping](work-discipline-validate-before-ship.md) — don't make Dean the test harness; prove fixes in the real runtime, diagnose with data, don't rapid-fire untested guesses
- [Optimize code & data](optimize-code-and-data.md) — Dean wants ongoing attention to efficiency (redundant fetches, polling, unbounded growth), flag + log opportunities, not just "it works"
- [Reset report style](reset_report_style.md) — Dean values the logged-data-backed, laid-out, detailed debrief style; a report in this style hit ResetXPDR's Test19 notes; may ask to reference it
- [Dean is red-green colorblind](dean_colorblind.md) — never let hue be the only cue on charts/UI; pair color with pattern; avoid green-vs-red/orange/purple pairings
- [Scenery static/config check](scenery_static_config_check.md) — recipe + Dean's 2026-11-14 per-airport disabled-objects list (statics + GSX-replaced only); updates REVERT them
- [DLSS setup → back to TAA](dlss_setup_preset_k.md) — 2026-10-29 Dean chose TAA over DLSS (felt worse); RHI/ReShade mod cleanup notes; AutoFPS OLOD leftovers land in UserCfg
- [AirPods audio stutter](airpods_audio_stutter.md) — sim audio crackles on CPU-heavy climb-outs over Bluetooth AirPods (frames clean); AirPods mic for SI forces HFP; fix = wired or separate mic
- [UserCfg scale gotchas](usercfg_scale_gotchas.md) — Texture Quality INVERTED (2=Medium, 1=High); check gfx_watch.js calibration before saying a setting went up/down
- [Sim Profile experiments](sim_profile_experiments.md) — v6.37.0 model: frozen Baseline · ABRP Suggested (proven adds) · Experimental + "flies next" dot; hand tests as an ABRP-PROFILE file in ABRP's inbox folder (only when Dean says queue it), paste is fallback
- [Flight-review experiment suggestions](flight_review_experiment_suggestions.md) — each "new flight" review: suggest an experiment only on real evidence, one at a time, never while one is active; silence when nothing
- [ABRP declutter catalog](abrp_declutter_catalog.md) — running list of unused areas Dean flags; catalog only until he asks; emptied by the 2026-12-19 audit (v6.43.0)
- [Settings lever map](settings_lever_map.md) — per-lever map: Aug-30 forum guide numbers vs Dean's measured tests (CPU/GPU, frametime, VRAM, size); update after every test; unmapped levers listed
- [EFB text field input lock](efb_text_field_input_lock.md) — "controls dead, sim not frozen" = focus stuck in SI Raven EFB "type to ATC" box; click out of the field
- [Scenery cleanup 2026-12-21](scenery_cleanup_2026-12-21.md) — 33 least-used airports deleted (109 GB); GSX profiles in MSFS_backup + gsx_removed.json
