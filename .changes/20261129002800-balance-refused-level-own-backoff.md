---
bump: patch
section: Fixed
---
- A safety order refused for insufficient balance is now retried on its own back-off instead of whenever another level is refused, and its 24-hour give-up continues across a bot reload
