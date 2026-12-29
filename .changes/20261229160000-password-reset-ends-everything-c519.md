---
bump: patch
section: Changed
---
- The command line password reset also removes the account's API keys, and prints what it removed and what it left. Webhook addresses are not changed. Open dashboards are disconnected when their session ends; a dashboard that is still signed in reconnects by itself.
