---
bump: patch
section: Fixed
---
- A trailing take profit that fired but did not close (refused by the exchange, or a chasing close whose price fell back below break-even) now puts the deal back to waiting for the take profit, with its orders placed again, instead of leaving it marked as closing or selling at a loss at market
