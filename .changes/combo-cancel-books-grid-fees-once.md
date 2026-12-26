---
bump: patch
section: Fixed
---

- Cancelling a combo deal that had already earned grid profit subtracted its grid fees a second time, so the profit of the deal, the bot and the profit history came out too low. Each fee is now subtracted once.
