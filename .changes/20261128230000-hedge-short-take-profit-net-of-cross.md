---
bump: patch
section: Fixed
---
- A spot hedge bot's short side no longer sizes its take-profit from everything it sold when it starts: a reduce-funds cross with the long side that its in-memory size had not yet lost was being added back on top, so the close bought the full sold amount instead of the open short
