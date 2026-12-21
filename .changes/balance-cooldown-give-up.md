---
bump: patch
section: Fixed
---
- Orders refused for insufficient balance are now given up on time when the refusal comes from the bot's own balance cooldown or from the short in-call retry on Bybit, KuCoin and Coinbase; held grid levels short of the same coin are given up together, with one notice per deal side
