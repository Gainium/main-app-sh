---
bump: patch
section: Fixed
---
- A DCA deal no longer keeps two take profit orders for its whole size when a restart changes the take profit price. The order at the old price is now cancelled before the new one is placed.
