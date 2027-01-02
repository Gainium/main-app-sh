---
bump: patch
section: Fixed
---

- When an exchange reports an order as new only after its cancellation was confirmed, the bot no longer treats that order as open. Before, the next take profit update could cancel the old order again and leave the current take profit on the exchange next to its replacement.
