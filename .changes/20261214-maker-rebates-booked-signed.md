---
bump: patch
section: Fixed
---
- A maker rebate reported by the exchange is now booked as a negative fee that lowers the deal's cost, instead of being replaced by the estimated fee; a fill the exchange reports as free on OKX is booked as free. This applies to every grid bot, including grids created before per-asset fee tracking.
