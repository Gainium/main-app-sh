---
bump: patch
section: Fixed
---
- A deal with several take-profit or stop-loss targets no longer leaves part of the position without a close order when a target fills in the same move as a limit reduce: a target that just filled no longer takes a share of what is left
