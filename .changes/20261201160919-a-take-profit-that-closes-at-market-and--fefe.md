---
bump: patch
section: Fixed
---
- A take profit that closes at market and is refused by the exchange is now retried after a growing cooldown, instead of only after a restart
