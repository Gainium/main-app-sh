---
bump: patch
section: Fixed
---
- An order whose placement response was lost, and that the exchange could not yet describe, is now asked about again a few minutes later: adopted if the exchange has it, otherwise retired and its grid or safety-order level placed again, instead of being held with no exchange order until a later reconcile. The bot log no longer says such an order reached the exchange before the exchange confirmed it.
