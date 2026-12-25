---
bump: patch
section: Fixed
---
- A limit close that follows the price keeps being re-priced, and goes to market at its timeout, when part of the deal was already closed by a split slice, a reduce or a take-profit target
