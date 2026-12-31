---
bump: patch
section: Fixed
---
- Combo bots: after an exchange changes the price precision or minimum order size of a pair, a restart recognises the grid orders already on the book and no longer places a second set beside them. A grid never rests more exits than it holds: the old order is confirmed cancelled before its replacement is placed, and a line too small for the exchange joins the next one
