---
bump: patch
section: Fixed
---
- Futures DCA deal whose position was closed on the exchange: its remaining DCA orders are now canceled and not sent again, on running and stopped bots
- Stopped bot that left its deals open now puts back a futures or spot take profit that was canceled on the exchange
