---
bump: patch
section: Fixed
---
- A DCA level listed under a deal's skipped levels now stays listed until an order of its own fills or rests. On deals with older DCA fills that no longer match any level's price, the level could drop off the list each time the bot reloaded, so the bot tried to place it again, the "stopped retrying" notice was repeated, and executing the level from the deal was refused.
