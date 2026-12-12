---
bump: patch
section: Fixed
---
- A futures grid bot now counts the executed part of a level the exchange cancelled in its position, live and when rebuilding on restart
- A futures grid bot no longer places a cancelled close order back when the resting closes would exceed the position
