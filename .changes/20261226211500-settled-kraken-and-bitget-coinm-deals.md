---
bump: patch
section: Fixed
---
- Deals and futures grid bots on a contract that Kraken futures or Bitget coin-margined settled are now closed automatically, as on the other exchanges. Bitget coin-margined deals on a unified account book the settlement price. Kraken publishes no settlement price to read, so there the deal closes with its profit marked unknown. Both need the matching connector release; until then the deal stays open.
