---
bump: patch
section: Fixed
---
- Kraken spot: a fill whose report named no pair was stored with its price rounded to two decimals. It is now priced with the pair of the stored order. A grid bot that restarts from a fill stored that way uses the real fill price, so it keeps its buy orders instead of cancelling them and trying to sell.
