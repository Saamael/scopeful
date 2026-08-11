#!/usr/bin/env node
/**
 * Scopeful MCP proxy — connects MCP-native agents (Claude Desktop, Cursor,
 * Windsurf) to the Scopeful pricing engine via STDIO.
 *
 * Usage:
 *   scopeful-mcp              Start the STDIO proxy
 *   scopeful-mcp setup        Install the scopeful MCP agent skill
 *   scopeful-mcp --help       Show help
 *
 * Requires SCOPEFUL_API_KEY in the environment.
 * Create a key at https://app.scopeful.org/keys
 *
 * For terminal/subprocess use, install @scopeful/cli instead:
 *   npm install -g @scopeful/cli
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---- Help ----
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Scopeful MCP v1.6.1

Usage:
  scopeful-mcp              Start the STDIO proxy (for MCP client config)
  scopeful-mcp setup        Install the scopeful MCP agent skill
  scopeful-mcp --help       Show this help

Requires SCOPEFUL_API_KEY in the environment.
Create a key at https://app.scopeful.org/keys

For terminal commands (recommend, calculate, list-tools, etc):
  npm install -g @scopeful/cli`);
  process.exit(0);
}

// ---- Setup ----
if (process.argv[2] === "setup") {
  setupSkill();
  process.exit(0);
}

// ---- Postinstall ----
if (process.argv[2] === "postinstall") {
  console.log(`\u2713 @scopeful/mcp installed.

This is the STDIO MCP proxy. To use it, your AI client must spawn it as an MCP server.

Get an API key at https://app.scopeful.org/keys and set SCOPEFUL_API_KEY in your environment.

Then add the server to your AI client. For Claude Code / Claude Desktop (claude_desktop_config.json or .mcp.json):

  {
    "mcpServers": {
      "scopeful": {
        "command": "npx",
        "args": ["-y", "@scopeful/mcp"],
        "env": { "SCOPEFUL_API_KEY": "<your-key>" }
      }
    }
  }

Easiest path: ask your AI coding agent to set it up. Paste this:

  "Install @scopeful/mcp. Add it as an MCP server in my Claude/Cursor config
   with command 'npx -y @scopeful/mcp' and env SCOPEFUL_API_KEY=<my-key>.
   Then run \`scopeful-mcp setup\` to install the agent skill."

After setup, restart your AI client.
`);
  process.exit(0);
}

// ---- STDIO Proxy ----
const API_KEY = process.env.SCOPEFUL_API_KEY;
if (!API_KEY) {
  process.stderr.write(
    "[scopeful-mcp] SCOPEFUL_API_KEY is not set. Create a key at https://app.scopeful.org/keys\n",
  );
  process.exit(1);
}

const REMOTE_URL =
  process.env.SCOPEFUL_MCP_URL ?? "https://app.scopeful.org/api/mcp";

startProxy().catch((err) => {
  process.stderr.write(`[scopeful-mcp] Fatal error: ${err.message}\n`);
  process.exit(1);
});

async function startProxy() {
  const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
  const { StdioServerTransport } =
    await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { CallToolRequestSchema, ListToolsRequestSchema } =
    await import("@modelcontextprotocol/sdk/types.js");

  process.stderr.write(`[scopeful-mcp] Connecting to ${REMOTE_URL}...\n`);

  const transport = new StreamableHTTPClientTransport(new URL(REMOTE_URL), {
    requestInit: { headers: { Authorization: `Bearer ${API_KEY}` } },
  });

  const client = new Client(
    { name: "scopeful-mcp", version: "1.6.1" },
    { capabilities: {} },
  );
  await client.connect(transport);
  process.stderr.write("[scopeful-mcp] Connected. Discovering tools...\n");

  const { tools } = await client.listTools();
  process.stderr.write(
    `[scopeful-mcp] Found ${tools.length} tool(s): ${tools.map((t) => t.name).join(", ")}\n`,
  );

  const server = new Server(
    { name: "scopeful", version: "1.6.1" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    process.stderr.write(`[scopeful-mcp] Calling tool: ${name}\n`);
    const result = await client.callTool({ name, arguments: args }, undefined, {
      timeout: 30000,
    });
    return result.isError
      ? { content: result.content, isError: true }
      : { content: result.content };
  });

  const stdio = new StdioServerTransport();
  await server.connect(stdio);
  process.stderr.write(
    "[scopeful-mcp] Ready. Accepting tool calls via STDIO.\n",
  );
}

// ---- Skill installer (scopeful-mcp setup) ----
function setupSkill() {
  const home = homedir();
  const skillSource = join(__dirname, "skill", "SKILL.md");
  const markdown = readFileSync(skillSource, "utf-8");

  for (const [dir, name] of [
    [
      join(home, ".agents", "skills", "scopeful"),
      "Agent skills (Claude Code, OpenCode)",
    ],
    [join(home, ".claude", "skills", "scopeful"), "Claude Code"],
    [join(home, ".cursor", "skills", "scopeful"), "Cursor"],
  ]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), markdown);
    console.log(`  ✓ ${name}`);
  }
  console.log("\nDone! Restart your agent to pick up the MCP skill.");
}
