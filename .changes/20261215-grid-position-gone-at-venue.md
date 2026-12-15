---
bump: patch
section: Fixed
---
- A futures grid whose position was closed on the exchange outside the bot (for example a liquidation the bot never received, or a manual close) now confirms it with two position reads five minutes apart, tells the user, clears the position and stops, instead of re-sending reduce-only levels the exchange refuses
