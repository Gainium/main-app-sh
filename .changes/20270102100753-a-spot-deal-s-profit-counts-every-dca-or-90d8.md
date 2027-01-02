---
bump: patch
section: Fixed
---
- A spot deal's profit counts every DCA order that filled. Recording that a deal could not place an order no longer drops a fill booked at the same moment, and a deal now checks its balances against its filled orders before it closes.
