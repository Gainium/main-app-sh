---
bump: patch
section: Fixed
---
- A DCA or Combo bot, or a terminal trade, whose start was cut off by a service restart stayed closed and locked with no message. It is now unlocked on the next service start (or when its worker is replaced), and the owner is told that it did not start, that no order was placed, and that it can be started again. Nothing is started automatically.
