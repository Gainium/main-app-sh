---
bump: patch
section: Fixed
---
- Combo: when a deal's exit orders add up to more than its position, the ones farthest from the price now wait and the nearest ones stay. Before, a restart could remove the exits the price would reach next
- Combo: an exit reduced to fit the position is no longer left below the exchange minimum, which was refused with a message to add funds. This can still happen when the position is too small for one minimum order per minigrid
