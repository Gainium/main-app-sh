---
bump: patch
section: Fixed
---
- A deal no longer keeps showing an out-of-band take profit from before a bot restart when nothing holds it any more (for example after switching to close at market); the stored held orders are re-checked when the bot starts
