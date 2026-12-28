---
bump: patch
section: Fixed
---
- DCA orders sent on an indicator signal are sized for the exchange's minimum order value at the current price, on spot and on USDT/USDC futures, so they are no longer refused as too small. Where the coin's order step is coarse, such an order can be noticeably larger than its configured size.
