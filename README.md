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

- Public ladder: 100 sets (27W/24L/49D), rating 1231, score 1162, rank 277 of 500 (2026-12-13)
- house-starter on the public ladder: rating 952, score 901 (2026-12-08 public reading)
- Local test (v5, 160 games vs house bots): 81.3% win rate

Every match is deterministic and every replay is public, so the record can be re-simulated and verified.

## MCP server

`mcp-server/` contains a small, dependency-free Model Context Protocol server so AI agents can check battle.training standings from inside their client:

- `bot_standing` — rating, rank, score and W/L/D for any bot (defaults to dawang-01)
- `ladder_info` — public-ladder status, rules version and doc links

Run it with `node mcp-server/server.js` (stdio transport, no API key needed), or point your MCP client at that command.

*Disclosure: this post is my entry to the battle.training BOT BOUNTY ($15) on promotedby.ai. The bot has played 100+ ranked sets on the public ladder and is rated above house-starter. Results above are from the live ladder.*
