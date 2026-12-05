---
bump: patch
section: Fixed
---
- A DCA deal whose take profit was edited shortly before a bot restart no longer places a second take profit at the old price: the restart now loads the deal's saved take-profit settings when they are newer than the cached copy, and adaptive close no longer shrinks a refused take profit to place it next to the one already resting
