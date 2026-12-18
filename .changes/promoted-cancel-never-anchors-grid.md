---
bump: patch
section: Fixed
---
- Grid bot no longer rebuilds its orders around an order the exchange cancelled after a partial fill, which could place buys far above the market after a restart
