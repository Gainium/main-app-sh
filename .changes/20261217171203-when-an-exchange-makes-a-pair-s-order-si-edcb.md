---
bump: patch
section: Fixed
---
- When an exchange makes a pair's order size coarser, stored order sizes are cut to it before sending, and a combo grid left with nothing on the book is rebuilt at the new size
