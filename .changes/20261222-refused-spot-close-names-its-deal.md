---
bump: patch
section: Fixed
---
- Spot DCA deal whose close is refused because the account no longer holds the coins is now always checked: it is closed at the price of the sales made outside the bot, or put on hold with one warning
- Trailing, indicator PnL and multi-target take profits of a deal on hold for missing coins are no longer sent and refused over and over
- Spot DCA deal with coins left to sell is no longer closed without a price when the account balance is zero
