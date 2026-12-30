---
bump: patch
section: Fixed
---
- A deal closed with a leftover sweep always keeps the sweep in its stored profit and balances. The close's own save could land last and put back the values from before the sweep.
