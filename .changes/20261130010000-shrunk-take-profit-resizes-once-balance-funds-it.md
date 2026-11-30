---
bump: patch
section: Fixed
---
- A take profit that adaptive close placed below the deal's size, because the free balance was short at the time, is now re-sized once the balance can fund more. Before, it stayed undersized for as long as the deal was open.
