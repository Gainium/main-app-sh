---
bump: patch
section: Fixed
---
- Add / reduce funds (REST v1 and v2, and the `addFunds` / `reduceFunds` webhooks) refuse a request that misspells `price` or `orderType`, or otherwise asks for a limit order without a price, instead of filling at market. Requests with a valid `price`, requests with no price, and other extra fields behave as before
