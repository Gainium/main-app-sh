---
bump: patch
section: Fixed
---
- A spot SHORT whose stop-loss buy-back the exchange refuses for balance no longer stays open with its stop loss switched off until a restart: the stop loss is retried on a growing interval, and the user is told how much quote it needs
- A profit-in-base spot SHORT closed after only part of it was bought back now records the coins still owed and warns the user when the account cannot pay for them
