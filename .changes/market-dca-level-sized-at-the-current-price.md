---
bump: patch
section: Fixed
---
- DCA levels sent as market orders are sized for the exchange's minimum order value at the current price, so a level the market has already passed is no longer refused as too small.
- A DCA level the exchange refused can be executed by hand from the deal.
