---
bump: patch
section: Fixed
---
- Spot grid bot: changing the range of a running bot now places buys below and sells above the current price; before, levels between the current price and the last filled order could be placed on the wrong side of the market and fill at once
