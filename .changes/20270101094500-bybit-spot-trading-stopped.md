---
bump: patch
section: Fixed
---
- When Bybit ends a spot pair, bots with an open deal on it now get the notice that the exchange stopped trading the pair. Before, the check could not recognise an ended Bybit spot pair and gave no notice
