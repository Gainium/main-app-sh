---
bump: minor
section: Added
---
- Public API add funds (DCA and Terminal deals) takes an optional `orderType`: `chasingLimit` or `split`, with the same parameters as the dashboard's add funds dialog. Combo deals and reduce funds keep market and limit orders only; anything unsupported is refused with a 400
