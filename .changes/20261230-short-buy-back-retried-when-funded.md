---
bump: patch
section: Fixed
---
- When a spot short closes and its last buy-back is refused for lack of balance although the account can pay for it, the bot now sends the buy-back once more. If it is refused again, the deal records the coins still owed and you get a warning with the amount
