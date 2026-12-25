---
bump: patch
section: Fixed
---
- Closing a DCA deal while a limit reduce is partly filled now closes everything the deal still holds; the filled part could be subtracted twice and left open
