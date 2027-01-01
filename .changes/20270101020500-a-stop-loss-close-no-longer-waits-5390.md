---
bump: patch
section: Fixed
---
- On Bybit and Bitget futures, a stop loss that closes a DCA deal at market no longer waits for each resting DCA order to be cancelled one after another. They are cancelled together, a few at a time per exchange account, so the closing order is sent sooner.
