---
bump: patch
section: Fixed
---
- When a deal is cancelled just as its entry order fills and the bot closes that position itself, the bot event now says so. It used to say the position was left open on the exchange and to close it there.
