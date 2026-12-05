---
bump: patch
section: Fixed
---
- DCA: a safety order fill recorded as filled but not yet counted in the deal balance when the bot restarted is now counted when the bot loads the deal, so the deal closes with the right position and profit
