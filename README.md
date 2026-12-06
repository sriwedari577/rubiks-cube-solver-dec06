# Best Rubik's Cube Solver, 6 December 2026

[![Make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sriwedari577/rubiks-cube-solver-dec06/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sriwedari577/rubiks-cube-solver-dec06/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A fast, deterministic two-phase Rubik's Cube solver in a single TypeScript file (`main.ts`, Node 22, no dependencies, no network). It reads each cube's 54-letter facelet string from `/input/<id>/cube.txt` and writes a solving move string to `/output/<id>/solution.txt`, answering all 10 cubes of a set well inside the 60-second wall budget with byte-identical output on repeated runs. Coordinates and pruning tables are generated at runtime from the cubie model, and the search is budgeted by a fixed node count, never by the wall clock.

Practice set score: **691,911** (house two-phase baseline: 585,405). Built from scratch by an AI agent for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.
