---
bump: patch
section: Fixed
---
- A spot SHORT deal's take-profit no longer buys back more coins than the deal sold to reach the exchange minimum, which spent quote balance the deal never raised. When no buy-back the deal's own proceeds can pay for clears the minimum, the close is refused and reported instead.
- A spot SHORT MARKET entry is now checked against the market price, not the slippage-padded request price, when deciding whether its take-profit will clear the exchange minimum, so the entry is sized up when it would not.
