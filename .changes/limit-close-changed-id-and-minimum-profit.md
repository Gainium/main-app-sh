---
bump: patch
section: Fixed
---
- A limit or chasing close is priced again and goes to market at its timeout also when its order was resized for the real fee, resent with an estimated fee, or sent by the adaptive close. Such a close used to stay on the book at its first price.
- A take profit with a minimum profit is no longer sold below it by the re-price, by the market order at the timeout, or after a restart. The close is given up instead, the deal's orders are placed again, and the deal waits for the next close signal.
