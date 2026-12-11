---
bump: patch
section: Fixed
---
- Coin-margined (inverse) futures positions now average their entry the way the exchange does (contracts divided by their value in coin), so take profit, stop loss and the trailing take profit's break-even check are priced from the real entry; open deals get the corrected average on start
