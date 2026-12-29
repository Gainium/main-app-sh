---
bump: patch
section: Fixed
---
- When a service restart cuts off the start of a DCA or Combo bot or a terminal trade, the owner is told only if the start was attempted within the last hour. An older one is unlocked without a message. The message now asks to check open orders and positions before starting again.
