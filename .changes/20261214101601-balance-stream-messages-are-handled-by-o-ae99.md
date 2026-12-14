---
bump: patch
section: Fixed
---
- Balance stream: messages are handled by one loop that survives a failing message, and the stream-restart listener is registered once instead of once per reconnect, so neither can grow memory without bound
