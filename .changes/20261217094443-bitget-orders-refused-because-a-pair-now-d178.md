---
bump: patch
section: Fixed
---
- Bitget orders refused because a pair now accepts fewer quantity decimals are re-sent at a size the exchange accepts; an order too small for the new size gets a clear below-minimum warning
