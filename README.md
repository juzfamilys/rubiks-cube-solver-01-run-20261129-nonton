# rubiks-cube-solver-01-run-20261129-nonton

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/juzfamilys/rubiks-cube-solver-01-run-20261129-nonton/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/juzfamilys/rubiks-cube-solver-01-run-20261129-nonton/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

Herbert Kociemba's two-phase algorithm, implemented from scratch in pure TypeScript: cubie model, coordinates, move and pruning tables built at startup by breadth-first search, then an iterative-deepening phase-1 search with an optimal phase-2 search inside it. It does not stop at the first solution — for every phase-1 depth it enumerates many phase-1 solutions, repeats the search in several sweeps with the move order rotated, tries the inverse cube as well, and keeps the shortest verified solution. Deterministic: fixed node budgets, fixed move order, no clock, no randomness; every candidate solution is replayed on the cube before it is written.

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt` (`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the directories, as in the kit's starter).

---

<sub>Entered on [make.fun](https://make.fun/?ref=rjw8f9z8&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
