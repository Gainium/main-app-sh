---
bump: patch
section: Fixed
---
- Neutral futures grids value the open position at the entry of its unpaired fills again. The read behind it left out the order status, so it found no fills and used the average of all fills instead. This affected net and unrealized P&L, the profit booked on close, and percentage take profit and stop loss.
