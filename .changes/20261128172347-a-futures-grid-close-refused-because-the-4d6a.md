---
bump: patch
section: Fixed
---
- A futures grid close refused because the position was already closed no longer puts the bot into error: the close ends, the position is reset and the bot stops. A grid bot now runs a single close chase at a time.
