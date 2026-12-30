---
bump: patch
section: Fixed
---
- When a spot deal closes, the bot no longer cancels its own market sale of the leftover coins while the exchange is still working on it. If the exchange ends that sale unsold, it is sent once more, and you are told if that fails too.
