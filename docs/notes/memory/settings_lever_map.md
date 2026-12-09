---
name: settings-lever-map
description: "Living map of every MSFS 2024 graphics lever — the forum guide's numbers vs what Dean's own Sim Profiles tests measured on his rig; update after every finished test"
metadata:
  node_type: memory
  type: project
  originSessionId: 169a96fe-eac5-4a96-b021-e23e74773bc5
  modified: 2026-12-04T21:36:16.686Z
---

Dean 2026-12-04: use the Sim Profiles experiments to MAP each settings lever and learn from it, not just to find upgrades. For each lever, record: CPU or GPU, whether it moves frametime or FPS, whether it moves video memory, and how big the change was. Tests can go up or down ([[flight-review-experiment-suggestions]]).

**Prior = the forum guide Dean shared 2026-08-30:** forums.flightsimulator.com/t/fs2024-graphics-settings-and-performance-guide-11-20-2024/667840. The author tested on an i9-9900K + RTX 3080 at 1440p, at uncapped FPS, so the guide's "% FPS" numbers are GPU-load hints, not frametime predictions for Dean's capped, CPU-bound, frame-generation rig (see the render-scaling row below).

**Second prior, the 2026 overview Dean shared 2026-12-04:** forums.flightsimulator.com/t/msfs-2024-graphic-settings-overview-in-2026/757241. It's by milesy1188, Feb 2026, on an i7-14700KF + RTX 5070 Ti 16GB, 4K Ultra, sim SU4, Fenix at KJFK, with no frame generation. Format per setting: FPS / CPU ms / GPU ms / VRAM / RAM / % change, then a visual-difference note, then "setting I'll choose". Biggest movers there:

| Setting change | Measured effect |
|---|---|
| Raytraced shadows off | +12.4% FPS |
| Displacement off | +9.7% FPS |
| Windshield to Medium | +6.9% FPS |
| Clouds High | +5% FPS |
| Ambient occlusion to Medium | +3.7% FPS |
| Cubemap reflections 196 | +3–4% FPS |
| Textures Ultra → Medium | −2 GB VRAM |
| Terrain LOD 400 → 100 | −2.7 GB VRAM |
| Photogrammetry off | −1.8 GB VRAM |

Buildings, shadow maps, contact shadows and OLOD showed roughly 0% change. One reply measured trees costing about 20 FPS over dense forest, against the author's 5%; scenery matters.

**Goal Dean set:** once the experiments are done, produce an overview in that same shape for HIS rig, measured from his real flights.

**Rig context:** 30 fps target, FSR frame generation to 60. ~55–60% of frames are CPU-bound. GPU busy is ~11.5 ms of a 33 ms frame. AutoFPS owns TLOD and OLOD (50/200), so profiles never test those.

**Measured on Dean's rig.** Each test is 3–4 flights compared against his usual flights. Changes are reported against the ±1σ noise band.

| Lever (test) | Guide says | Dean measured | Verdict |
|---|---|---|---|
| Light shafts High→Ultra (Nov 10, n=4) | GPU, ~0% | GPU −0.7 ms (noise), P99 −0.14, VRAM +4.5 pts (borderline) | No effect |
| Contact shadows High→Ultra (Nov 18, n=3) | GPU −5% | GPU +0.7 ms, P99 −0.14, VRAM flat | Free (airport-aware taxi) |
| Raymarched reflections High→Ultra (Nov 25, n=3) | GPU −6% | GPU +0.16 ms, P99 +0.06, VRAM −6 pts (noise) | Free |
| Render scaling 120→130% (Dec 1, n=3) | GPU −72% at 125 (uncapped) | GPU +1.0 ms, P99 +0.54 (in noise), VRAM +5.4 pts (real, σ 1.0); AutoFPS headroom on payware ground p05 3% | Free, but Dean DROPPED it (less headroom, no visible gain) |
| Rocks Off→Medium (Oct 30 history run, n=5) | CPU −7%, GPU −5% | No measurable cost | Adopted |

**Lesson so far:** GPU-quality levers barely touch Dean's frametimes. The card has slack and the CPU sets the pace. Their real cost shows up as video memory and AutoFPS GPU headroom, which render scaling proved. Judge GPU levers on VRAM and headroom first. Judge CPU levers on felt stutters and taxi stutter.

**Not yet mapped (current value; guide's claim):**
- Displacement mapping (On; CPU −4%, GPU −8.5%). Best CPU-lever step-down candidate.
- Trees (Medium; GPU-heavy in forests).
- Buildings (Medium; ~4% GPU).
- Terrain shadows (256; GPU −15% at 2048).
- Shadow maps (1536; ~0.5%).
- Texture resolution (Medium; VRAM-only, +2.7 GB Low→Ultra).
- Pre-caching (Ultra; CPU −11%; trades peak FPS for consistency).
- Glass cockpit refresh (High; guide says no cost).
- Water waves (High; GPU −8%).
- Cubemap reflections (192; ~3%).

**In progress:** Displacement mapping On→Off, queued 2026-12-04 through the inbox (step-down mapping test, 3 flights). Guides predict: 2024 CPU −4% / GPU −8.5%; 2026 +9.7% FPS. My prediction: GPU busy −0.5 to −1 ms, smoothness within noise unless the CPU side matters. Interim 2/3 (2026-12-09, KDFW-KTUL + CYUL-CYYZ): ABRP verdict COSTS on P99 (+0.97 ms vs base, σ 0.61) but airborne P99 stayed 17.6-17.7; the gap comes from long payware taxis (KDFW dep 23.3, CYYZ arr 23.0), not the lever. GPU busy −0.2 ms (noise), VRAM peak −1.4 pts, felt stutters within noise. Reading so far: displacement is ~free on this CPU-bound rig either way, so turning it off buys nothing; expect Drop.

**What Dean can see (2026-12-04):** stutters, pixelated or blocky clouds, and shimmering. He can't pick out small detail changes. So a setting whose only payoff is fine detail is a good step-down candidate, and anything touching clouds (volumetric clouds quality) or shimmering (anti-aliasing, render scale, sharpening) is visually protected.

**How to apply:**
- Use both guides in three ways. (a) Each test states their predicted cost as the hypothesis, and the verdict says whether Dean's rig agreed. (b) Order the queue by their predicted size, biggest first. (c) Where the two guides disagree (trees 5% vs ~20 FPS in forest; raytraced shadows 8% vs 12%; buildings ~4% vs 0%), that lever is worth testing on Dean's own flights.
- After every finished test, add its measured row here.
- When suggesting the next test, prefer an unmapped lever whose guide claim matters for Dean's bottleneck: CPU levers for smoothness, VRAM levers for headroom.
- Say what the test is meant to learn, not only whether it might be an upgrade.
