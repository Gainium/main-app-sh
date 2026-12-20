---
bump: patch
section: Changed
---
- Public API add/reduce funds endpoints refuse order-type fields they do not support (such as `orderType` or `useLimitPrice`) with a 400 instead of ignoring them and placing a market order; send `price` for a limit order
