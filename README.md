# Scopeful MCP server and CLI

Scopeful is a reference-board workspace for AI creation. You save prompts,
images, and results together, and a copilot writes tool-aware prompts for
Midjourney, Kling, Krea, Runway, and around 40 other creative AI tools. It also
maintains a hand-verified USD pricing reference for those tools.

This repository holds the two public client packages that connect an AI agent to
the Scopeful pricing engine and workspace: an MCP server and a terminal CLI.
Both talk to the same endpoint. Both are MIT licensed.

If you are looking for the product itself, it lives at
[scopeful.org](https://www.scopeful.org).

> Scopeful.org is independent and unaffiliated with other projects that share
> the name, including scopeful.dev, scopeful.io, and scopeful.com.

## Install

```bash
# MCP server, for Claude Code, Claude Desktop, Cursor, Windsurf, Cline, Continue
npx -y @scopeful/mcp

# or the terminal client
npm install -g @scopeful/cli
```

Add the server to your MCP client config:

```json
{
  "mcpServers": {
    "scopeful": {
      "command": "npx",
      "args": ["-y", "@scopeful/mcp"],
      "env": { "SCOPEFUL_API_KEY": "sk_mcp_your_api_key_here" }
    }
  }
}
```

Create a key at [app.scopeful.org/keys](https://app.scopeful.org/keys). Key
creation is not paywalled. Usage is metered against your account allowance, which
the app shows as a percentage; heavier operations consume more of it than light
ones.

## Tools

The server advertises 19 tools. All 19 are listed to every key. The four write
tools return an error envelope unless the key was created with the
`workspace:write` permission, which is an opt-in checkbox and off by default.

### Pricing and catalog

| Tool | What it does |
| --- | --- |
| `recommend_tool` | Start here. Cost-ranked tool, model, and plan combinations for a stated goal, with integration-skill pointers. |
| `calculate_pricing` | Exact USD cost of generating N images or videos on a named tool and model. Compares subscription, pay-per-use, and credit-bundle routes. |
| `compare_tools` | Side-by-side ranking of 2 to 3 named tools for the same task. |
| `list_tools` | Catalog enumeration, filterable by category. |
| `get_tool` | Full pricing structure for one tool: plans, models, per-resolution pricing, bundles. |
| `list_models` | Canonical model catalog, filterable by type, kind, or provider. |
| `get_skill` | The full SKILL.md playbook for a given tool, delivered inline. No install step. |
| `retrieve_workflow` | Fuzzy search over vetted multi-step workflows. |
| `team_workflows` | Search team-scoped workflow templates. Requires a team-scoped key. |
| `get_usage` | The calling key's MCP usage for the current period. |

### Workspace

Scoped to the calling key's own user on every query.

| Tool | What it does |
| --- | --- |
| `list_boards` | Your boards, with item counts. |
| `get_board` | One board with its pinned prompts, images, and workflows. |
| `search_images` | Your saved reference images, by description or tags. |
| `search_prompts` | Your saved prompts, by title or text. |
| `get_generation_history` | Completed image-generation jobs, with prompt, model, cost, and outputs. |
| `save_prompt` | Save a prompt to your library. Write. |
| `save_image` | Save an image by URL to your reference library. Write. |
| `add_to_board` | Pin a prompt, image, or workflow to a board. Write. |
| `create_board` | Create a board. Write. |

Every response carries `meta.staleness_days`, so an agent can tell the user how
old a price is instead of presenting it as current.

## How it connects

The Scopeful MCP server runs remotely as Streamable HTTP at
`https://app.scopeful.org/api/mcp`. `@scopeful/mcp` is a thin STDIO proxy to it,
which is what most MCP clients expect to spawn. There is no local server to run
and no `mcp-remote` wrapper needed. Point `SCOPEFUL_MCP_URL` elsewhere to
override the upstream.

`@scopeful/cli` speaks to the same endpoint. It runs as an interactive REPL, or
one-shot with `--json` for use as an agent subprocess.

## What is in this repository

```
packages/mcp    @scopeful/mcp    STDIO proxy, agent skill, README
packages/cli    @scopeful/cli    REPL and one-shot client, agent skill, README
```

Both packages depend only on `@modelcontextprotocol/sdk`.

**What is not here:** the pricing engine, the web application, and the browser
extension are closed source. This repository is the client surface, not the
server implementation. If you are evaluating Scopeful as a data source, the
thing to review is the tool contract above and the responses you get back, not
the code that produces them.

## Requirements

Node.js 18 or newer, and an MCP client that can spawn a process and speak
JSON-RPC over stdio.

## Links

- Product: [scopeful.org](https://www.scopeful.org)
- Tool pricing reference: [scopeful.org/tools](https://www.scopeful.org/tools)
- API keys: [app.scopeful.org/keys](https://app.scopeful.org/keys)
- npm: [@scopeful/mcp](https://www.npmjs.com/package/@scopeful/mcp), [@scopeful/cli](https://www.npmjs.com/package/@scopeful/cli)

## License

MIT. See [LICENSE](LICENSE).
