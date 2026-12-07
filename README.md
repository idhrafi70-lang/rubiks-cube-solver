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
  coordinates, guided by the **max of three joint BFS pruning tables**
  — (twist, flip), (twist, slice) and (flip, slice) — far stronger
  than the three separate tables, so the enumeration is ~12x cheaper
  and runs to completion. Moves are tried best-first (lowest child
  heuristic, keys computed once, no allocation in the DFS).
  Iterative deepening from the heuristic lower bound; candidates are
  collected at the minimal depth and two depths deeper, and — only
  when that still leaves the total at 21 or worse — one depth deeper
  still (a 13-move prefix can hide a 7-move phase 2), under its own
  tighter node/solution caps.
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
| this solver | **643,510** | 20.2 moves |
| house baseline (two-phase 1.0.0) | 585,405 | 21.7 moves |

Solution lengths on the practice set: 20, 20, 21, 20, 20, 20, 20, 19,
21, 21. Runtime ≈ 18 s of CPU for the whole set of 10 (limit 60 s),
fully deterministic (verified byte-identical across repeated runs:
grade-local reproduces the outputs byte for byte).
On two freshly drawn sets (kit generator, new seeds) it scored
667,855 and 664,797, beating the previous version's 660,103 and
616,617 on the same sets.

## Files

- `main.ts` — the whole solver (entry point).
- `LICENSE` — MIT.

## Licence

MIT.
