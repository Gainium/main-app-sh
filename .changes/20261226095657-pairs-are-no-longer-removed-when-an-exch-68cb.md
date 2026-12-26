---
bump: patch
section: Fixed
---
- Pairs are no longer removed when an exchange answers the hourly pair update with an incomplete list. A pair is removed once the exchange has left it out for a full day, or at once when the exchange reports that its trading ended.
