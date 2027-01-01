---
bump: patch
section: Fixed
---
- When the exchange liquidates a futures position, its DCA or combo deal now closes as liquidated, with its real loss, even if the pair was removed from the bot's list after the deal opened. Before, the bot ignored the liquidation and the deal stayed open. A removed pair still opens no new deals.
- A liquidation the bot does not act on is now logged with the reason, instead of as a dropped late fee.
