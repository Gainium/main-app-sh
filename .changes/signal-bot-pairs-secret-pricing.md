---
bump: minor
section: Changed
---
- Signal Bot: pairs come from the signal — a new market is added to the bot on its first signal, with optional quote, allow and block filters.
- Signal Bot: every signal must carry the bot's own secret (shown in the alert message, regenerable); a missing or wrong secret is refused and never logged.
- Signal Bot: Max open deals is a required whole number of 1 or more (default 1) and is the bot's hard limit.
