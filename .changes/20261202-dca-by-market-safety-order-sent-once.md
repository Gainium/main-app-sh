---
bump: patch
section: Fixed
---
- A DCA-by-market safety order is no longer sent a second time while its fill is still being booked, so the take profit is resized to the whole position straight away
- An order the exchange confirms during a status lookup now records the exchange's order id instead of keeping a placeholder
