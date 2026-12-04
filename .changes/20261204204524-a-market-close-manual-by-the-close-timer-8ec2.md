---
bump: patch
section: Fixed
---
- A market close (manual, by the close timer or by webhook) of a deal with a fixed take-profit price is priced at the market instead of the take-profit price, so it fills on venues that bound market orders by price
