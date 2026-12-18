---
bump: patch
section: Fixed
---
- The missed-fill failsafe now re-checks once, two minutes later, a resting order the price traded through only briefly, so a limit order filled by a short spike is booked within minutes when the account has no live order stream
