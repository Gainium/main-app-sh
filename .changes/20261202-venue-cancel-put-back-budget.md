---
bump: patch
section: Fixed
---
- A bot no longer places the same order back every few seconds when the exchange cancels it each time it is placed. A level is placed back at most 3 times in 10 minutes, then held with a growing pause, and the bot shows one warning.
