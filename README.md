[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/faaatopoa-byte/makefun-rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/faaatopoa-byte/makefun-rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

A solver for the 3x3x3 Rubik's Cube, written for the make.fun bounty [Build the best Rubik's Cube solver](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129). It reads ten scrambled cubes and writes a solution for each one. Shorter solutions score more, so the solver spends its time budget looking for short ones instead of stopping at the first solution it finds.

## How it works

The solver is a two-phase Kociemba search written from scratch in one file, `main.ts`. Phase 1 drives the cube into the G1 subgroup, where all pieces are oriented and the four slice edges sit in the slice. Phase 2 then solves the cube inside that subgroup with its ten moves. Move tables for the phase coordinates and four pruning tables are built by breadth-first search when the program starts, which takes about a second.

Finding one two-phase solution is the easy part. The search then keeps going:

- It collects phase-1 solutions for the cube and for its inverse, sorts them by a lower bound on the total length, and solves phase 2 optimally for the most promising ones first.
- It repeats the search with the cube rotated so that a different axis plays the role of the up-down axis. That gives phase 1 a different subgroup to aim at, and some cubes get shorter solutions that way.
- Phase-1 sequences may pass through G1 and leave it again. The excursion sometimes reaches a G1 state with a shorter phase 2 than any first-entry state.
- A reducer merges neighbouring turns of one face, including turns separated by an opposite-face turn, at the seam between the phases.

Every candidate solution is replayed on the cube model before it is accepted, and a plain first-solution search stands behind the improvement search as a safety net, so no cube goes unanswered. Search budgets count nodes, never time or randomness, so two runs on the same input produce byte-identical output.

## Running it

The program needs Node 22 or later and nothing else. It reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` for each instance id in the input directory and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`, creating the output directories itself. The defaults are `/input` and `/output`.

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Each `cube.txt` holds a 54-letter facelet string in U, R, F, D, L, B order. Each `solution.txt` holds the moves separated by spaces, using the usual notation: a face letter for a clockwise quarter turn, plus `2` for a half turn or `'` for a counter-clockwise quarter turn.

## Measured results

On the practice set from the bounty kit, the solver scores 715,552 with the kit's scorer. The house baseline scores 564,967 on the same set. Solutions run 16 to 20 moves, against the baseline's 21 to 22.

On six synthetic sets built with the kit generator's scramble rule (16 to 18 moves, no cancelling neighbours), the solver beat the baseline on every set, by margins between 102,756 and 193,173 points. Average solution length was 17.8 to 19.0 moves, against 21.2 to 21.8 for the baseline.

A full run over ten cubes takes about 10 seconds on this machine, table building included. The slowest single cube took about 1.7 seconds.

## License

MIT. See `LICENSE`.
