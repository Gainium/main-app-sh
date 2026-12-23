---
bump: patch
section: Fixed
---
- A stop loss the exchange refuses, or sells only in part, stays active and is sent again within seconds while the price is past its level. Before, long, futures and combo deals could stay open until the bot service restarted
- A refused trailing stop loss keeps its level instead of starting again from the current price
- A stop loss order lost to an exchange timeout is sent again once the exchange confirms it never received it
