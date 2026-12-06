---
bump: patch
section: Fixed
---
- API keys restricted to paper or real trading can read the bot and indicator schemas (/api/v2/discovery/*) whatever trading context the request names; those schemas are the same in both contexts. Every other route still refuses the other context.
