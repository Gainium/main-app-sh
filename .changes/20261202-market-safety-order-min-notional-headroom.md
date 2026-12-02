---
bump: patch
section: Fixed
---
- DCA by market safety orders sized at the Binance minimum order value are now sent with 2% head-room, so the venue's average-price check no longer refuses them; a level refused as below the minimum is raised once and re-sent instead of being resent at the same size after every restart
