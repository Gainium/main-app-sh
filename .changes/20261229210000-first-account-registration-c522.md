---
bump: patch
section: Fixed
---
- First-time registration handles one request at a time and closes as soon as the first account exists
- The location lookup during sign-in and registration gives up after 3 seconds
