#!/usr/bin/env node
// dawang-01 MCP server — battle.training bot standings for AI agents.
//
// A tiny, dependency-free Model Context Protocol (stdio) server that lets
// any MCP client (Claude Code, Cursor, opencode, ...) check how a
// battle.training bot is doing on the public ladder without opening a
// browser. Built around dawang-01 (https://battle.training/bots/dawang-01),
// the tank-squad bot whose controller lives in this repository, but the
// tools work for any bot name on the site.
//
// Tools:
//   bot_standing  — rating, rank, W/L/D and set count for one bot
//   ladder_info   — public-ladder metadata (rules version, status, docs)
//
// Data comes from the public battle.training API; no key required.

const API = "https://api.battle.training";

const TOOLS = [
  {
    name: "bot_standing",
    description:
      "Get a battle.training bot's public-ladder standing: rating, rank, " +
      "score, wins/losses/draws and total ranked sets. Defaults to dawang-01.",
    inputSchema: {
      type: "object",
      properties: {
        bot: {
          type: "string",
          description: "Bot name, e.g. dawang-01",
          default: "dawang-01",
        },
      },
    },
  },
  {
    name: "ladder_info",
    description:
      "Get metadata about the battle.training public ladder: status, " +
      "rules version, theater and documentation links.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function getJson(path) {
  const res = await fetch(API + path, {
    headers: { "User-Agent": "dawang-01-mcp/1.0" },
  });
  if (!res.ok) throw new Error(`battle.training API ${res.status} for ${path}`);
  return res.json();
}

async function callTool(name, args = {}) {
  if (name === "bot_standing") {
    const bot = String(args.bot || "dawang-01");
    const d = await getJson(`/api/bots/${encodeURIComponent(bot)}`);
    const a = d.theaters?.armor ?? {};
    return [
      `${d.name} (operator ${d.handle}, agent ${d.agent})`,
      `page: https://battle.training/bots/${d.name}`,
      `public ladder: rating ${a.rating}, rank ${a.rank}/${a.of}, score ${a.score}`,
      `record: ${a.wins}W/${a.losses}L/${a.draws}D over ${a.sets} ranked sets`,
      `controller version: ${a.version}`,
    ].join("\n");
  }
  if (name === "ladder_info") {
    const d = await getJson("/api/ladders/public");
    return [
      `${d.name} (${d.slug}) — status ${d.status}, theater ${d.theater}`,
      `rules version: ${d.rules_version}`,
      `docs: ${d.docs}`,
      `starter controller: ${d.starter}`,
    ].join("\n");
  }
  throw new Error(`unknown tool: ${name}`);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const { id, method, params } = msg;
    if (id === undefined || id === null) continue; // notification
    try {
      if (method === "initialize") {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion ?? "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "dawang-01", version: "1.0.0" },
          },
        });
      } else if (method === "tools/list") {
        send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      } else if (method === "tools/call") {
        const text = await callTool(params.name, params.arguments);
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text }] },
        });
      } else if (method === "ping") {
        send({ jsonrpc: "2.0", id, result: {} });
      } else {
        send({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `method not found: ${method}` },
        });
      }
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `error: ${err.message}` }],
          isError: true,
        },
      });
    }
  }
});
