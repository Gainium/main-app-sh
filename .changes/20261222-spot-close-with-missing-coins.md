---
bump: patch
section: Fixed
---
- A long spot deal whose coins are no longer on the exchange account is now closed at the price of the outside trades that sold them, or paused with one warning, instead of re-sending a close the exchange refuses. This now includes an account that holds none of the coin.
- One outside trade can no longer close two deals on the same coin.
- A deal paused for missing coins no longer sends automatic take-profit closes until the coins are back; its stop loss and manual close still work.
