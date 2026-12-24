---
bump: patch
section: Fixed
---
- Spot short DCA: the filled part of a DCA order is no longer bought back a second time when the bot restarts right after the take profit fills
- DCA: a take profit that was planned again is no longer left beside the old one when a deal save was still waiting, for example with a limit reduce resting
