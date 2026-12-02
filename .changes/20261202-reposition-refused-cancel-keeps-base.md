---
bump: patch
section: Fixed
---
- DCA: when the exchange refuses to cancel a base order being moved with price, the bot keeps that order and asks again on the next check instead of placing a second base order next to it
