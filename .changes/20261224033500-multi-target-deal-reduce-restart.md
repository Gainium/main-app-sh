---
bump: patch
section: Fixed
---

- In the simulator, a DCA deal with several take-profit targets could keep missing or wrongly sized targets when the bot restarted just as a reduce filled. The start-up check now places them again for the position that is left.
