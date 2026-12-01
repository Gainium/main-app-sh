---
bump: patch
section: Fixed
---
- The unit-test workflow compiles and runs again: the standalone lockfile now resolves `@gainium/indicators` and `@gainium/backtester` at the versions the code is built against, the workflow provides the Redis service the suite expects, and a few specs no longer depend on test order, machine speed or state left in Redis by earlier tests, while the integration harness sets up the bot fields it was missing
