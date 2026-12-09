---
bump: patch
section: Fixed
---
- A spot short that closes with coins it could not buy back now records and reports them when the balance or price could not be read at close, when its stop loss or uncut take profit bought back less than was sold, and when the rest is under the exchange's base minimum
