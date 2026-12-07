# Rubik's Cube Solver

An original two-phase (Kociemba-style) solver for the make.fun bounty
**"Build the best Rubik's Cube solver, 6 December 2026"**
(`rubiks-cube-solver-01-run-20261206`). Written from scratch in
TypeScript (Node 22, no dependencies, no network, no clock).

## How it works

- **Cubie model** — corner/edge permutation + orientation, with the six
  face turns as defined by the task (Kociemba facelet order U,R,F,D,L,B).
- **Phase 1** — reach the subgroup H (oriented corners/edges, middle-slice
  edges inside the slice) with IDA* over the twist/flip/slice
  coordinates, guided by a **joint (twist, flip) BFS pruning table**
  (diameter 9, far stronger than the three separate tables) plus the
  slice table. Iterative deepening from the heuristic lower bound;
  candidates are collected at the minimal depth and two depths deeper.
- **Phase 2** — solve inside H with the ten moves U,D,R2,L2,F2,B2,
  guided by BFS pruning tables over corner permutation, U/D-edge
  permutation and slice-edge permutation, plus the joint
  (corner-perm, slice-perm) and (U/D-edge-perm, slice-perm) tables.
  Each candidate gets iterative deepening (so the first success is its
  shortest phase 2), bounded by a per-candidate node cap; candidates
  are tried most-promising-first (lowest d1 + h2) and only up to the
  depth that could still beat the best total found, with same-face
  boundary moves merged.
- **Deterministic** — every budget is a node count, never the wall
  clock, so two runs answer byte-identical. No `Date.now`, no
  `Math.random`, no environment reads.

## Usage

```
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

Local run on the practice set (from the kit directory):

```
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Results (practice set, kit scorer)

| | score | mean length |
|---|---|---|
| this solver | **609,417** | 21.0 moves |
| house baseline (two-phase 1.0.0) | 585,405 | 21.7 moves |

Solution lengths on the practice set: 21, 23, 21, 21, 20, 21, 23, 19,
21, 21. Runtime ≈ 8 s for the whole set of 10 (limit 60 s), fully
deterministic (verified byte-identical across repeated runs, and on
three freshly drawn random sets, where it also beat the baseline every
time).

## Files

- `main.ts` — the whole solver (entry point).
- `LICENSE` — MIT.

## Licence

MIT.
