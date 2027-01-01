---
bump: patch
section: Fixed
---
- A limit order on Binance filled by trades at exactly its own price is now found by the fill failsafe within minutes when the account gets no live order updates. Before, only a price that went past the order was noticed.
- The fill failsafe no longer pauses its checks because one connector server is busy while another has room.
- Bots that close by indicator share one price request per symbol instead of asking the exchange once per open deal, which leaves more of the exchange's request limit for orders.
- A retried latest-price request now asks for the right symbol.
