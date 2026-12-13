---
bump: patch
section: Fixed
---
- Not-enough-balance counters left over from the old key scheme are now dropped the first time a bot reads them, not only on its next refused order. Grid bots no longer skip the balance-change retry check for those old level keys and log them on every balance change, and an old refusal no longer keeps the bot's not-enough-balance flag set.
