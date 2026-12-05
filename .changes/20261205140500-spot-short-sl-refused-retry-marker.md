---
bump: patch
section: Fixed
---
- A refused spot short stop-loss buy-back now records its pending retry on the deal, and clears it when the close is accepted or the deal ends, so a stuck retry can be detected reliably
