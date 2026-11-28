---
bump: patch
section: Fixed
---
- DCA close now books the executed part of a safety order the bot cancelled at close when the cancel answer still read CANCELED, so the deal no longer closes with a negative base balance and understated profit
