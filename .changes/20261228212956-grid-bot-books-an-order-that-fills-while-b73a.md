---
bump: patch
section: Fixed
---
- Grid bot books an order that fills while a restart is still placing it, places its opposite order and no longer buys or sells that level again; a fill of the last 7 days without a trade is booked on the next restart
