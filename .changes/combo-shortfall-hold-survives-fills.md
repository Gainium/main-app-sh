---
bump: patch
section: Fixed
---
- Futures combo bots no longer re-send closing grid orders the exchange keeps refusing after a fill, when the exchange holds a smaller position than the deal records: the bot now sends only the closing levels that position can cover
