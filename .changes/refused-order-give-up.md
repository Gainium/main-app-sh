---
bump: minor
section: Changed
---
- Orders the exchange keeps refusing are now given up on time instead of being re-sent indefinitely: an opening order stops after its refusal type's limit (24 h, or 7 days for a closed market) and the user is told; a take profit, stop loss or other closing order drops to one re-send every 6 hours and stops after 30 days, leaving the position open for a manual close. Re-entering the API key or re-approving the Hyperliquid builder fee lets the orders go again at once.
