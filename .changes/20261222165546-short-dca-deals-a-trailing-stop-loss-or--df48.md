---
bump: patch
section: Fixed
---
- Short DCA deals: a trailing stop loss or trailing take profit keeps following the price after a DCA order fills. It could stay at its old level, and move further away instead of closing when price reached it
