---
bump: patch
section: Fixed
---
- Orders on a pair whose market is closed: one probe order per pair instead of every order being sent and refused, and no bot event per held refusal (the once-per-spell notice stays); bot error events now name the pair
