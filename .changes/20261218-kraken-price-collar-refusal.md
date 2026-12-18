---
bump: patch
section: Fixed
---
- Kraken Futures orders refused for being priced too far from the market now wait for the price like other venues' price-band refusals, instead of being re-sent at the same price, shown as a raw error code and then given up
