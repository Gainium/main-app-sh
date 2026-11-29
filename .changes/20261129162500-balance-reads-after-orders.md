---
bump: patch
section: Fixed
---
- A balance check made right after an order is placed or cancelled always reads the exchange again, instead of reusing an answer read before the order (or while it was in flight)
