---
bump: patch
section: Fixed
---
- A futures close that Hyperliquid refuses for being under its $10 minimum no longer puts the bot in error: the deal keeps its stop loss, take profit and trailing, the user is told once, and the close is asked again every minute
