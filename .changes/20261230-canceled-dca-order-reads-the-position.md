---
bump: patch
section: Fixed
---
- Futures DCA bots check the position on the exchange before placing a cancelled DCA order again. If you closed the position on the exchange, the order is not sent, the deal's other DCA orders are cancelled, and the deal gets a warning
- When the exchange refuses a futures DCA take-profit because another close order already covers the position, the bot now keeps checking: the take-profit goes back if the position is still open, and the deal's DCA orders are taken off if it is gone
