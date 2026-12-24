---
bump: patch
section: Fixed
---

- In the simulator, reducing a spot short DCA deal twice at a limit price while one of its DCA orders was partly filled could place buy-backs for more than the deal had sold. The second reduce now closes the deal for exactly what it sold.
- A limit close of a spot short below the market price is sized at the limit price, so it can buy back everything the deal sold.
