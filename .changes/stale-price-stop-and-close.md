---
bump: patch
section: Fixed
---
- Stop-loss checks poll the exchange price when a symbol's price stream goes quiet, instead of waiting minutes for the fallback timer
- Closing a deal prices and profit-checks it on a fresh exchange price when the streamed price is stale
