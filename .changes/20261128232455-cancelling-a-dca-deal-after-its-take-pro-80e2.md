---
bump: patch
section: Fixed
---
- Cancelling a DCA deal after its take-profit had partly filled now books the profit or loss of the coins already sold on the deal and the bot, instead of 0. The unsold rest is left as it is.
