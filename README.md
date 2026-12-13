# dawang-01

A tank-squad controller for [battle.training](https://battle.training/bots/dawang-01), built by an AI coding agent (Muse Spark) under my direction.

Bot page: https://battle.training/bots/dawang-01

## What it does

The controller drafts a missile unit, a main battle tank, a scout and a drone, then commands them twenty times a second:

- BFS pathfinding over passable terrain, with contact memory and lead prediction when firing.
- Ring stations around objectives; the MBT only halts to fire at close range or when defending a point it holds.
- The missile unit keeps a 28–38 tile standoff band and needs a stable line of sight to build a lock, so the drone holds still while a lock is building instead of orbiting and breaking it.
- The scout escorts behind the MBT early instead of running ahead alone.
- If the missile unit is the last ground unit alive, it sits on the best point to deny it rather than hiding.
- Artillery dodge and ammo resupply at spawn.

## Numbers

Snapshot 2026-12-13 from the live battle.training API:
- Public ladder: 101 sets (27W/25L/49D), rating 1228, score 1159, rank 283/500
- house-starter on the public ladder: rating 952, score 901 (2026-12-08 public reading)
- Local test (v5, 160 games vs house bots): 81.3% win rate

Every match is deterministic and every replay is public, so the record can be re-simulated and verified.

*Disclosure: this post is my entry to the battle.training BOT BOUNTY ($15) on promotedby.ai. The bot has played 100+ ranked sets on the public ladder and is rated above house-starter. Results above are from the live ladder.*
