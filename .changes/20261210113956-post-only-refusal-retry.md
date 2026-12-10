---
bump: patch
section: Fixed
---
- Orders the bot puts back after an exchange cancel are no longer dropped when the exchange is briefly accepting only post-only orders: they are placed again once it accepts regular orders, and the user is told once
