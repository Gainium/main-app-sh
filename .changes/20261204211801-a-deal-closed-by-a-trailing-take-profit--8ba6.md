---
bump: patch
section: Fixed
---
- A deal closed by a trailing take profit now books the filled part of a safety order the bot cancelled when the cancel confirmation arrived after the exchange's own report, so the closed deal's balance and profit include it.
