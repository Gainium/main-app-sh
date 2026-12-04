---
bump: patch
section: Fixed
---
- A futures deal whose take-profit the exchange kept refusing because it holds no position is now closed once the exchange has said so for an hour, as its warning says. A take-profit the exchange accepted and then cancelled unfilled no longer restarted that hour, and the bot now re-reads the position itself when the hour is up instead of waiting for the next take-profit send.
