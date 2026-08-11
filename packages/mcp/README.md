# @scopeful/mcp

STDIO MCP proxy that connects MCP-native agents (Claude Desktop, Claude Code, Cursor, Windsurf, Antigravity, Cline, Continue) to the Scopeful pricing engine.

The proxy speaks MCP locally on stdin/stdout, forwards tool calls to `https://app.scopeful.org/api/mcp` over HTTPS, and ships back the responses. No `mcp-remote`, no path issues, no `npx` gymnastics.

> For terminal/subprocess use, install [`@scopeful/cli`](https://www.npmjs.com/package/@scopeful/cli) instead. Both packages hit the same endpoint, use the same key, and are tracked identically.

## Install + configure

```bash
npm install -g @scopeful/mcp
```

The `postinstall` hook prints a paste-ready snippet for your AI agent to configure itself. Read it after install.

Generate an API key at <https://app.scopeful.org/keys>, then set it in the environment for the agent that will spawn the proxy.

### Claude Code / Claude Desktop

Add to `claude_desktop_config.json` (or `.mcp.json` for Claude Code):

```json
{
  "mcpServers": {
    "scopeful": {
      "command": "npx",
      "args": ["-y", "@scopeful/mcp"],
      "env": {
        "SCOPEFUL_API_KEY": "sk_mcp_your_api_key_here"
      }
    }
  }
}
```

### Cursor

Settings > Features > MCP > + Add New MCP Server:

- Name: `scopeful`
- Type: `command`
- Command: `npx -y @scopeful/mcp`
- Env: `SCOPEFUL_API_KEY=sk_mcp_your_api_key_here`

### Windsurf / OpenCode / other MCP clients

Add the same `scopeful` server block under `mcpServers` in your client's workspace or global config.

## What you get

The proxy exposes whatever tools the Scopeful MCP server advertises at startup, currently 19. Ten cover deterministic cost calculation, discovery, skill delivery, and workflow retrieval. Nine reach into your own Scopeful workspace.

### Pricing and catalog (10)

| Tool                | Use it for                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `recommend_tool`    | **Start here for discovery.** Ranked tool+model+plan combos with cost rationale + integration-skill pointers.                         |
| `get_skill`         | **Universal skill delivery.** Returns the full SKILL.md playbook for a tool by slug. No install required, works for every MCP client. |
| `calculate_pricing` | Exact cost for a named model + volume + access.                                                                                       |
| `compare_tools`     | Side-by-side ranking of 2-3 named tools.                                                                                              |
| `list_tools`        | Catalog enumeration, filterable by category.                                                                                          |
| `list_models`       | Canonical model catalog, filterable by type/kind/provider.                                                                            |
| `get_tool`          | Full pricing structure for one tool (plans, models, bundles); also returns the tool's `integration_skills` array.                     |
| `retrieve_workflow` | Fuzzy-searches vetted multi-step workflows. Pro subscribers only.                                                                     |
| `team_workflows`    | Search the caller's team-scoped workflow templates. Requires a team-scoped API key.                                                   |
| `get_usage`         | Return the caller's MCP usage for the current calendar month. Personal + team (when team-scoped).                                     |

### Workspace (9)

These read and write your own Scopeful boards, prompts, and reference images. Every query is scoped to the calling key's user.

| Tool                     | Use it for                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `list_boards`            | List your boards with item counts.                                                                                            |
| `get_board`              | One board by name or ID with its pinned prompts, images, and workflows. Images get fresh 1-hour signed URLs.                  |
| `search_images`          | Search your saved reference images by description or tags.                                                                    |
| `search_prompts`         | Search your saved prompts by title or text.                                                                                   |
| `get_generation_history` | Your completed Copilot image jobs, with prompt, model, cost, and output URLs.                                                 |
| `save_prompt`            | Save a prompt to your library. **Write.**                                                                                     |
| `save_image`             | Save an image by URL to your reference library. Costs 1 credit for AI vision tagging. **Write.**                              |
| `add_to_board`           | Pin a prompt, image, or workflow to a board. **Write.**                                                                       |
| `create_board`           | Create a new board. **Write.**                                                                                                |

The four write tools need a key created with the `workspace:write` permission
(an opt-in checkbox when you create the key, off by default). Read tools work on
any key. All 19 are advertised to every key regardless. The write ones return an
error envelope if the key lacks the permission.

Every response carries `meta.staleness_days`. Surface it to the user when it matters.

## Install the agent skill (optional)

```bash
scopeful-mcp setup
```

Drops the `scopeful` skill into `~/.agents/skills/`, `~/.claude/skills/`, and `~/.cursor/skills/`. Restart your agent to pick it up.

## Environment variables

| Variable           | Required | Default                            | Notes                                                                                              |
| ------------------ | -------- | ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `SCOPEFUL_API_KEY` | Yes      | —                                  | Bearer token for `https://app.scopeful.org/api/mcp`. Create one at <https://app.scopeful.org/keys>. |
| `SCOPEFUL_MCP_URL` | No       | `https://app.scopeful.org/api/mcp` | Override the upstream endpoint. Useful for local development against a mock server.                |

## Requirements

- Node.js `>=18` (declared in `engines`).
- An MCP client capable of spawning the proxy and speaking JSON-RPC over stdio.

## License

MIT
