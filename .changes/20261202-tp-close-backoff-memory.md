---
bump: patch
section: Fixed
---
- A take-profit close the exchange keeps refusing now backs off 1 → 2 → 4 → 8 → 15 minutes as intended, instead of restarting at one minute whenever the price returns to the level more than two minutes after the last refusal
