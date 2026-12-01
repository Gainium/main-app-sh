---
bump: patch
section: Fixed
---
- Kraken key verification now explains that an API secret which is not valid base64 (truncated, or swapped with the key) cannot be signed, instead of reporting it as the exchange's reply with a stack trace; Kraken Futures connections also get a reminder that they need a Futures API key.
