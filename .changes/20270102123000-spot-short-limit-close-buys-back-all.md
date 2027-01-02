---
bump: patch
section: Fixed
---
- A spot short deal closed with a limit order now buys back all the coins it sold when the account has enough free quote, instead of leaving an amount too small for a second order. Re-priced orders and the market order after the timeout keep the full size
- When a spot short deal closes and more than 1% of the coins it sold stay unbought because the amount is below the exchange minimum, the deal now records them and warns, also when the account has enough free quote
