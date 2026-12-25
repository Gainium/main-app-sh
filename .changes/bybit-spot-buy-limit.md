---
bump: patch
section: Fixed
---
- Bybit spot buys refused for insufficient balance now report the amount Bybit allows, and the retry guard uses that amount instead of the stored free balance
