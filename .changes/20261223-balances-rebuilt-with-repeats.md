---
bump: patch
section: Fixed
---
- When a DCA bot's start takes repeated added funds out of a deal, it now also rebuilds the deal's balances from its filled orders. A deal whose saved balances lacked an addition could show too small a size, and closing it by hand could leave part of it open
