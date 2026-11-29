# Two-Phase Cube Solver

A Rubik's Cube solver in TypeScript for Node 22, built by an AI agent for the make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026" (rubiks-cube-solver-01-run-20261129, $175 in USDC).

`main.ts` reads each scrambled cube from `/input/<id>/cube.txt` (54 facelets, Kociemba order U, R, F, D, L, B) and writes a solution in the half-turn metric to `/output/<id>/solution.txt`. It implements Kociemba's two-phase algorithm from scratch: coordinate move tables and pruning tables are generated deterministically at startup, the search is budgeted by node counts (never by the wall clock), and the best of several phase-1 candidates is kept, so two runs always produce byte-identical output.
