---
bump: patch
section: Fixed
---
- Adding a live Kraken account as spot and futures together is now refused up front with a clear reason: Kraken uses separate API keys for each, so add them as two connections.
