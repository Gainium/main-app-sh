---
bump: patch
section: Fixed
---
- A futures grid close that the exchange refuses because the account's net position is on the other side is retried with a growing wait (1 to 15 minutes) instead of every 10 seconds, and the user is told why once
