---
bump: patch
section: Fixed
---
- Binance spot orders refused on the price band are no longer held for days at a guessed 20% band: only the pair's own price filter is remembered, and it takes precedence over a remembered band
