---
name: efb-text-field-input-lock
description: "All controls dead but sim not frozen" = keyboard focus stuck in an EFB text box (SI Raven "type to ATC"); fix = click out of the field
metadata:
  type: project
---

Symptom Dean has hit at least twice (second time 2026-12-21/22, near 7,000 ft): every input stops working, so it looks like the sim froze, but frames keep rendering. Quitting the Couatl script and replugging the USB controllers did NOT fix it.

Root cause found by Dean: the in-sim EFB (Tab key opens it; he runs SayIntentions' Raven EFB there) still had keyboard focus in the "type to ATC" text box, which was full of keyboard gibberish. While a text field holds focus, MSFS routes input to it instead of the aircraft. Clicking out of the field restored the controls instantly.

**Why:** easy to misdiagnose as a freeze, a GSX/Couatl hang or a USB dropout. ABRP's freeze detection would show nothing (the sim keeps presenting frames).
**How to apply:** if Dean reports "controls dead, sim still running", ask about an open EFB/text field first; the fix is click out of the field (or Esc) before closing the EFB. Not an ABRP bug and not a performance problem. Related: [[process-lasso-si-affinity-fence]].
