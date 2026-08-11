#!/usr/bin/env node

// ---- boards ----

async function cmdBoards(client, _args, isJson) {
  const result = await callMcp(client, "list_boards", {});
  if (isJson) { println(jsonFormat(result)); return; }
  const boards = result?.data?.results;
  if (!boards?.length) { println(); printWarning("No boards found."); println(); return; }
  println();
  println(section("Your Boards"));
  println();
  const rows = boards.map((b) => ({
    name: b.name,
    items: String(b.itemCount ?? 0),
    lastUsed: b.lastUsedAt?.slice(0, 10) || "—",
  }));
  println(table([
    { key: "name", header: "Name" },
    { key: "items", header: "Items", align: "right" },
    { key: "lastUsed", header: "Last Used" },
  ], rows));
  println();
  println(dim(`Run scopeful board <name> to view items.`));
  println();
}

// ---- board ----

async function cmdBoard(client, args, isJson) {
  const name = args.join(" ");
  if (!name) { printError("Usage: scopeful board <name>"); process.exit(1); }
  const result = await callMcp(client, "get_board", { board: name });
  if (isJson) { println(jsonFormat(result)); return; }
  const d = result?.data;
  if (d?.error === "ambiguous_name") {
    println(); printWarning("Multiple boards match. Pick one:");
    for (const c of d.candidates || []) println(`  ${cyan(c.id)}  ${dim(c.name)}`);
    println(dim(`\nUse the ID: scopeful board ${d.candidates?.[0]?.id}`));
    println(); return;
  }
  if (d?.error === "board_not_found") { println(); printWarning("Board not found."); println(); return; }
  if (!d?.board) { println(); printWarning("No data returned."); return; }
  println();
  println(section(`${d.board.name}${d.board.lastUsedAt ? ` (last used ${d.board.lastUsedAt.slice(0, 10)})` : ""}`));
  println();
  const items = d.items || [];
  for (const item of items) {
    const typeLabel = item.itemType === "prompt" ? "Prompt" : item.itemType === "image" ? "Image" : "Workflow";
    println(`  ${orange("•")} [${typeLabel}] ${item.title || item.name || item.promptText?.slice(0, 60) || item.itemId}`);
    if (item.description) println(`    ${dim(item.description)}`);
  }
  println();
}

// ---- images ----

async function cmdImages(client, args, isJson) {
  const flags = parseFlags(args);
  const query = args.filter(a => !a.startsWith("--")).join(" ");
  const params = {};
  if (query) params.query = query;
  if (flags.tags) params.tags = flags.tags.split(",").map(t => t.trim());
  if (flags.limit) params.limit = Number(flags.limit);
  const result = await callMcp(client, "search_images", params);
  if (isJson) { println(jsonFormat(result)); return; }
  const images = result?.data?.results;
  if (!images?.length) { println(); printWarning("No images found."); println(); return; }
  println();
  println(section(`Reference Images (${images.length})`));
  println();
  for (const img of images) {
    println(`  ${orange("•")} ${img.description || img.id}`);
    if (img.tags?.length) println(`    Tags: ${img.tags.join(", ")}`);
    if (img.width) println(`    ${img.width}×${img.height}`);
  }
  println();
}

// ---- prompts ----

async function cmdPrompts(client, args, isJson) {
  const flags = parseFlags(args);
  const query = args.filter(a => !a.startsWith("--")).join(" ");
  const params = {};
  if (query) params.query = query;
  if (flags.id) params.id = flags.id;
  if (flags.limit) params.limit = Number(flags.limit);
  const result = await callMcp(client, "search_prompts", params);
  if (isJson) { println(jsonFormat(result)); return; }
  const prompts = result?.data?.results;
  if (!prompts?.length) { println(); printWarning("No prompts found."); println(); return; }
  println();
  println(section(`Saved Prompts (${prompts.length})`));
  println();
  for (const p of prompts) {
    println(`  ${orange("•")} ${p.title || "Untitled"}`);
    if (p.platform) println(`    Platform: ${p.platform}`);
    println(`    ${dim(p.promptText?.slice(0, 120) || p.originalPrompt?.slice(0, 120))}`);
    println();
  }
}

// ---- history ----

async function cmdHistory(client, args, isJson) {
  const flags = parseFlags(args);
  const params = {};
  if (flags.limit) params.limit = Number(flags.limit);
  const result = await callMcp(client, "get_generation_history", params);
  if (isJson) { println(jsonFormat(result)); return; }
  const jobs = result?.data?.results;
  if (!jobs?.length) { println(); printWarning("No generation history found."); println(); return; }
  println();
  println(section(`Generation History (${jobs.length})`));
  println();
  for (const j of jobs) {
    println(`  ${orange("•")} ${j.modelSlug}`);
    println(`    ${dim(j.prompt?.slice(0, 80))}`);
    if (j.costUsd) println(`    Cost: ${money(j.costUsd)}`);
    if (j.completedAt) println(`    Completed: ${j.completedAt.slice(0, 10)}`);
    println();
  }
}

// ---- save-prompt ----

async function cmdSavePrompt(client, args, _isJson) {
  const flags = parseFlags(args);
  const text = args.filter(a => !a.startsWith("--")).join(" ");
  if (!text) {
    printError("Usage: scopeful save-prompt <prompt-text> [--title <title>] [--platform <platform>] [--tags t1,t2]");
    process.exit(1);
  }
  const params = { prompt_text: text };
  if (flags.title) params.title = flags.title;
  if (flags.platform) params.platform = flags.platform;
  if (flags.tags) params.tags = flags.tags.split(",").map(t => t.trim());
  const result = await callMcp(client, "save_prompt", params);
  const d = result?.data;
  if (d?.error === "write_permission_required") {
    println();
    printError("Write permission required. Create a key with write access at https://app.scopeful.org/keys");
    println();
    return;
  }
  if (d?.saved) {
    println();
    printSuccess(`Prompt saved: "${d.saved.title}"`);
    println(dim(`ID: ${d.saved.id}`));
    println();
  } else {
    println(); printError(result?._mcpError || "Failed to save prompt."); println();
  }
}
/**
 * Scopeful CLI v1.6.1 — query the Scopeful pricing engine from the terminal.
 *
 * Two modes:
 *   1. Interactive — `scopeful` with no args opens a REPL with / commands,
 *      numbered selections, and guided flows for discovery.
 *   2. Command — `scopeful <command> [args]` for one-shot queries. Outputs
 *      pretty tables by default; pass `--json` for raw JSON (agent use).
 *
 * Every call hits https://app.scopeful.org/api/mcp with the
 * SCOPEFUL_API_KEY env var or the stored key from `scopeful login`.
 *
 * Install:  npm install -g @scopeful/cli
 * Setup:    scopeful login     (interactive or with key)
 *           scopeful setup     (install the agent skill)
 *           scopeful           (open interactive REPL)
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  getApiKey,
  saveApiKey,
  clearApiKey,
  maskKey,
  validateApiKey,
  credentialsPath,
  credentialsAreReadable,
} from "./credentials.mjs";
import {
  bold,
  dim,
  orange,
  red,
  green,
  yellow,
  cyan,
  gray,
  error as _errStyle,
  success as okStyle,
  money,
  table,
  section,
  keyValue,
  println,
  printError,
  printSuccess,
  printWarning,
  json as jsonFormat,
} from "./format.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VERSION = "1.6.1";
const REMOTE_URL =
  process.env.SCOPEFUL_MCP_URL ?? "https://app.scopeful.org/api/mcp";

const DATA_COMMANDS = [
  "recommend",
  "calculate",
  "list-tools",
  "list-models",
  "compare",
  "get-tool",
  "retrieve-workflow",
  "team-workflows",
  "usage",
  "boards",
  "board",
  "images",
  "prompts",
  "history",
  "save-prompt",
];

const ALL_COMMANDS = [
  "login",
  "logout",
  "whoami",
  "status",
  "setup",
  "postinstall",
  ...DATA_COMMANDS,
];

main().catch((e) => {
  printError(e?.message ?? String(e));
  process.exit(1);
});

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    return;
  }

  const command = process.argv[2];

  // No command → interactive mode
  if (!command) {
    if (!process.stdin.isTTY) {
      printHelp();
      return;
    }
    return runInteractive();
  }

  if (!ALL_COMMANDS.includes(command)) {
    // Suggest the closest match for common typos
    const suggestion = suggestCommand(command);
    if (suggestion && suggestion !== command) {
      printError(
        `Unknown command: "${command}". Did you mean "${suggestion}"?`,
      );
    } else {
      printError(`Unknown command: "${command}".`);
      println(
        dim(`  Run `) +
          orange("scopeful --help") +
          dim(` for the full command list.`) +
          dim(`\n  Or run `) +
          orange("scopeful") +
          dim(` (no args) to open the interactive REPL.`),
      );
    }
    process.exit(1);
  }

  switch (command) {
    case "postinstall":
      return runPostinstall();
    case "login":
      return runLogin();
    case "logout":
      return runLogout();
    case "whoami":
      return runWhoami();
    case "status":
      return runStatus();
    case "setup":
      return setupSkill();
    default:
      return runDataCommand(command, process.argv.slice(3));
  }
}

function suggestCommand(input) {
  const lower = input.toLowerCase();
  // Only suggest from actual valid commands
  const matches = ALL_COMMANDS.filter(
    (c) => c.startsWith(lower) || lower.startsWith(c),
  );
  if (matches.length === 0) {
    // Try Levenshtein-ish: find closest by first 2 chars
    const prefix = lower.slice(0, 2);
    const prefixMatches = ALL_COMMANDS.filter((c) => c.startsWith(prefix));
    return prefixMatches[0] ?? null;
  }
  return matches[0] ?? null;
}

function printHelp() {
  println();
  println(`${bold("Scopeful CLI")} ${dim(`v${VERSION}`)}`);
  println(dim("AI pricing intelligence in your terminal"));
  println();
  println(`${bold("Usage:")}`);
  println(
    `  ${orange("scopeful")}                          ${dim("open interactive REPL")}`,
  );
  println(
    `  ${orange("scopeful <command> [args] [--json]")}   ${dim("one-shot query (raw JSON with --json)")}`,
  );
  println();
  println(`${bold("Auth:")}`);
  println(
    `  ${cyan("login")} [api-key]                    ${dim("authenticate (interactive if no key)")}`,
  );
  println(
    `  ${cyan("logout")}                             ${dim("remove stored credentials")}`,
  );
  println(
    `  ${cyan("whoami")}                             ${dim("show active API key (masked)")}`,
  );
  println(
    `  ${cyan("status")}                             ${dim("auth + setup state")}`,
  );
  println(
    `  ${cyan("setup")}                              ${dim("install agent skill")}`,
  );
  println();
  println(`${bold("Data:")}`);
  println(
    `  ${cyan("recommend")} <type> <access> <vol>    ${dim("rank tool+model combos by cost")}`,
  );
  println(`       ${dim("--budget N")}  ${dim("monthly budget in USD")}`);
  println(`       ${dim("--billing")}   ${dim("monthly (default) | annual")}`);
  println(
    `  ${cyan("calculate")} <slug> <qty> <access>     ${dim("exact cost for a model")}`,
  );
  println(`       ${dim("[resolution] [billing-cycle]")}`);
  println(
    `  ${cyan("list-tools")} [--category <cat>]      ${dim("list AI tools (image|video|music)")}`,
  );
  println(
    `       ${dim("--limit N")}    ${dim("max results (1-50, default 20)")}`,
  );
  println(
    `  ${cyan("list-models")} [--type <t>] [--kind <k>]  ${dim("list AI models")}`,
  );
  println(
    `  ${cyan("compare")} <model> <t1> <t2> [t3] <qty> <access>  ${dim("side-by-side pricing")}`,
  );
  println(`       ${dim("--resolution <tier>")}`);
  println(
    `  ${cyan("get-tool")} <slug>                     ${dim("full pricing structure for one tool")}`,
  );
  println(
    `  ${cyan("retrieve-workflow")} <query>          ${dim("search vetted multi-step workflows")}`,
  );
  println(
    `  ${cyan("team-workflows")} <query>             ${dim("search your team's workflow library")}`,
  );
  println(
    `  ${cyan("usage")} [--json]                     ${dim("MCP usage for the current month")}`,
  );
  println();
  println(`${bold("Workspace:")}`);
  println(
    `  ${cyan("boards")}                             ${dim("list your boards")}`,
  );
  println(
    `  ${cyan("board")} <name>                       ${dim("get a board with all items")}`,
  );
  println(
    `  ${cyan("images")} [query] [--tags t1,t2]      ${dim("search reference images")}`,
  );
  println(
    `  ${cyan("prompts")} [query] [--id <uuid>]      ${dim("search saved prompts")}`,
  );
  println(
    `  ${cyan("history")} [--limit N]                 ${dim("generation job history")}`,
  );
  println(
    `  ${cyan("save-prompt")} <text> [--title T]     ${dim("save a prompt (requires write key)")}`,
  );
  println();
  println(
    `${dim("Auth: scopeful login stores your key in ~/.scopeful/credentials.json.")}`,
  );
  println(`${dim("SCOPEFUL_API_KEY env var overrides the stored key.")}`);
  println(`${dim("Get a key at https://app.scopeful.org/keys")}`);
  println();
}

function runPostinstall() {
  println();
  println(`${okStyle("✓")} ${bold("@scopeful/cli installed")}`);
  println();
  println(dim("Get an API key at ") + orange("https://app.scopeful.org/keys"));
  println();
  println("Then either:");
  println(
    `  ${dim("•")} Run ${orange("scopeful login")} to store the key (interactive), or`,
  );
  println(
    `  ${dim("•")} Set ${orange("SCOPEFUL_API_KEY")} in your environment.`,
  );
  println();
  println("To install the agent skill for your AI coding agent:");
  println(`  Run ${orange("scopeful setup")} — or just ask your agent:`);
  println(
    `    ${dim('"Install @scopeful/cli, run `scopeful login` with my key, then `scopeful setup` to enable the agent skill."')}`,
  );
  println();
}

async function runLogin() {
  // Accept key from (in order): --key flag, positional arg, stdin, prompt.
  const flagIdx = process.argv.indexOf("--key");
  let key =
    (flagIdx !== -1 ? process.argv[flagIdx + 1] : null) ||
    process.argv[3] ||
    process.env.SCOPEFUL_API_KEY ||
    null;

  if (!key && !process.stdin.isTTY) {
    key = await readStdin();
  }
  if (!key) {
    key = await prompt("Enter your Scopeful API key: ");
  }
  if (!key) {
    printError("No API key provided. Get one at https://app.scopeful.org/keys");
    process.exit(1);
  }
  key = key.trim();
  if (!key.startsWith("sk_")) {
    printError(
      "Invalid key format. Scopeful API keys start with sk_. Get a key at https://app.scopeful.org/keys",
    );
    process.exit(1);
  }

  process.stdout.write("Validating against the Scopeful API...");
  const ok = await validateApiKey(key);
  if (!ok) {
    process.stdout.write(" ✗\n");
    printError(
      "Invalid or expired API key. Get a new one at https://app.scopeful.org/keys",
    );
    process.exit(1);
  }
  process.stdout.write(" ✓\n");

  saveApiKey(key);
  printSuccess(`Logged in. Credentials stored at ${credentialsPath()}`);
  println(
    dim("Run ") +
      orange("scopeful setup") +
      dim(" to install the agent skill."),
  );
  println(
    dim("Run ") + orange("scopeful") + dim(" to open the interactive REPL."),
  );
}

function runLogout() {
  if (!existsSync(credentialsPath())) {
    println(dim("Not logged in."));
    return;
  }
  clearApiKey();
  printSuccess(`Logged out. Credentials removed from ${credentialsPath()}`);
}

function runWhoami() {
  const key = getApiKey();
  if (!key) {
    printError("Not logged in. Run `scopeful login` first.");
    process.exit(1);
  }
  println(
    keyValue([
      ["API key", maskKey(key)],
      [
        "Source",
        process.env.SCOPEFUL_API_KEY
          ? "SCOPEFUL_API_KEY env var"
          : credentialsPath(),
      ],
    ]),
  );
}

function runStatus() {
  const key = getApiKey();
  const fromEnv = !!process.env.SCOPEFUL_API_KEY;

  const skillDirs = [
    [join(homedir(), ".agents", "skills", "scopeful-cli"), "Agent skills"],
    [join(homedir(), ".claude", "skills", "scopeful-cli"), "Claude Code"],
    [join(homedir(), ".cursor", "skills", "scopeful-cli"), "Cursor"],
  ];
  const installed = skillDirs.filter(([d]) => existsSync(d));

  println();
  println(
    keyValue([
      ["Logged in", key ? green("yes") : red("no")],
      ["Key", key ? maskKey(key) : "—"],
      ["Source", fromEnv ? "SCOPEFUL_API_KEY env var" : credentialsPath()],
      ["Credentials file", credentialsAreReadable() ? "present" : "missing"],
      [
        "Agent skill",
        installed.length > 0
          ? green(
              `installed (${installed.length} location${installed.length === 1 ? "" : "s"})`,
            )
          : yellow("not installed — run ") + orange("scopeful setup"),
      ],
    ]),
  );
  println();
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      input += chunk;
    });
    process.stdin.on("end", () => resolve(input.trim()));
    process.stdin.resume();
  });
}

function prompt(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      input += chunk;
      if (input.includes("\n")) {
        process.stdin.pause();
        resolve(input.trim());
      }
    });
    process.stdin.on("end", () => resolve(input.trim()));
    process.stdin.resume();
  });
}

function setupSkill() {
  const home = homedir();
  const skillSource = join(__dirname, "skill", "SKILL.md");
  const markdown = readFileSync(skillSource, "utf-8");

  for (const [dir, name] of [
    [join(home, ".agents", "skills", "scopeful-cli"), "Agent skills"],
    [join(home, ".claude", "skills", "scopeful-cli"), "Claude Code"],
    [join(home, ".cursor", "skills", "scopeful-cli"), "Cursor"],
  ]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), markdown);
    println(`  ${okStyle("✓")} ${name}`);
  }
  println();
  println(dim("Done! Restart your agent to pick up the CLI skill."));
}

// ---- Interactive mode ----

async function runInteractive() {
  const apiKey = getApiKey();
  if (!apiKey) {
    println();
    printError("Not logged in.");
    println(
      dim("Run ") +
        orange("scopeful login") +
        dim(" first, or set ") +
        orange("SCOPEFUL_API_KEY") +
        dim(" in your environment."),
    );
    println();
    process.exit(1);
  }

  // Lazy import to keep startup fast for non-interactive commands
  const { startInteractive } = await import("./interactive.mjs");

  const client = await connectMcp(apiKey);
  try {
    await startInteractive({
      client,
      close: async () => {
        try {
          await client.close();
        } catch {
          // ignore close errors
        }
      },
    });
  } finally {
    try {
      await client.close();
    } catch {
      // ignore
    }
  }
}

async function connectMcp(apiKey) {
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");

  const transport = new StreamableHTTPClientTransport(new URL(REMOTE_URL), {
    requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
  });

  const client = new Client(
    { name: "scopeful-cli", version: VERSION },
    { capabilities: {} },
  );
  await client.connect(transport);
  return client;
}

// ---- Data commands (non-interactive) ----

function wantsJson(args) {
  return args.includes("--json");
}

function withoutJsonFlag(args) {
  return args.filter((a) => a !== "--json");
}

async function runDataCommand(command, args) {
  const API_KEY = getApiKey();
  if (!API_KEY) {
    printError(
      "Not logged in. Run `scopeful login` or set SCOPEFUL_API_KEY in the environment. Get a key at https://app.scopeful.org/keys",
    );
    process.exit(1);
  }

  const isJson = wantsJson(args);
  const cleanArgs = withoutJsonFlag(args);

  const client = await connectMcp(API_KEY);
  try {
    switch (command) {
      case "recommend":
        return await cmdRecommend(client, cleanArgs, isJson);
      case "calculate":
        return await cmdCalculate(client, cleanArgs, isJson);
      case "list-tools":
        return await cmdListTools(client, cleanArgs, isJson);
      case "list-models":
        return await cmdListModels(client, cleanArgs, isJson);
      case "compare":
        return await cmdCompare(client, cleanArgs, isJson);
      case "get-tool":
        return await cmdGetTool(client, cleanArgs, isJson);
      case "retrieve-workflow":
        return await cmdRetrieveWorkflow(client, cleanArgs, isJson);
      case "team-workflows":
        return await cmdTeamWorkflows(client, cleanArgs, isJson);
      case "usage":
        return await cmdUsage(client, cleanArgs, isJson);
      case "boards":
        return await cmdBoards(client, cleanArgs, isJson);
      case "board":
        return await cmdBoard(client, cleanArgs, isJson);
      case "images":
        return await cmdImages(client, cleanArgs, isJson);
      case "prompts":
        return await cmdPrompts(client, cleanArgs, isJson);
      case "history":
        return await cmdHistory(client, cleanArgs, isJson);
      case "save-prompt":
        return await cmdSavePrompt(client, cleanArgs, isJson);
      default:
        printError(`Unhandled data command: ${command}`);
        process.exit(1);
    }
  } finally {
    try {
      await client.close();
    } catch {
      // ignore
    }
  }
}

async function callMcp(client, name, args, timeout = 15000) {
  const result = await client.callTool(
    { name, arguments: args || {} },
    undefined,
    { timeout },
  );
  const text = result.content?.find((c) => c.type === "text");
  if (!text) return { _toolNotFound: true, _tool: name };

  const raw = text.text;
  if (typeof raw === "string" && raw.startsWith("MCP error")) {
    const notFoundMatch = raw.match(/Tool (\w+) not found/);
    if (notFoundMatch) {
      return { _toolNotFound: true, _tool: notFoundMatch[1] };
    }
    return { _mcpError: raw };
  }

  try {
    return JSON.parse(raw);
  } catch {
    return { _raw: raw };
  }
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const val = args[i + 1];
      if (val && !val.startsWith("--")) {
        flags[key] = val;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

// ---- recommend ----

async function cmdRecommend(client, args, isJson) {
  const [outputType, accessType, volume] = args;
  if (!outputType || !accessType || !volume) {
    printError(
      "Usage: scopeful recommend <output-type> <access-type> <volume> [--budget N] [--billing monthly|annual]",
    );
    process.exit(1);
  }

  const flags = parseFlags(args);
  if (!["image", "video", "music"].includes(outputType)) {
    printError(
      `Output type must be one of: image, video, music. Got: "${outputType}"`,
    );
    process.exit(1);
  }
  if (!["api", "ui", "node"].includes(accessType)) {
    printError(
      `Access type must be one of: api, ui, node. Got: "${accessType}"`,
    );
    process.exit(1);
  }
  const vol = Number(volume);
  if (!Number.isFinite(vol) || vol < 1 || !Number.isInteger(vol)) {
    printError(`Volume must be a positive integer. Got: "${volume}"`);
    process.exit(1);
  }
  if (flags.budget) {
    const budget = Number(flags.budget);
    if (!Number.isFinite(budget) || budget <= 0) {
      printError(`Budget must be a positive number. Got: "${flags.budget}"`);
      process.exit(1);
    }
  }
  const params = {
    outputType,
    accessType,
    volume: vol,
  };
  if (flags.kind) params.kind = flags.kind;
  if (flags.resolution || flags.resolutionTier)
    params.resolutionTier = flags.resolution || flags.resolutionTier;
  if (flags.billing) params.billingCycle = flags.billing;
  if (flags.budget) params.maxMonthlyUsd = Number(flags.budget);
  if (flags.limit) params.limit = Number(flags.limit);
  if (flags["use-case"] || flags.useCase)
    params.useCase = flags["use-case"] || flags.useCase;

  const result = await callMcp(client, "recommend_tool", params, 30000);

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (!result?.data?.recommendations?.length) {
    printWarning("No recommendations found for this combination.");
    return;
  }

  const recs = result.data.recommendations;
  const query = result.data.query || {};

  println();
  println(
    section(
      `Top ${recs.length} for ${query.output_type} via ${query.access_type} @ ${query.volume}/mo`,
    ),
  );
  if (query.max_monthly_usd) {
    println(dim(`  Budget: ${money(query.max_monthly_usd)}/mo`));
  }
  println();

  const rows = recs.map((r, i) => ({
    n: i + 1,
    tool: r.tool.name,
    model: r.model.name,
    strategy: r.strategy,
    plan: r.plan_name || "—",
    res: r.resolution_tier || "—",
    total: r.est_monthly_usd,
    per: r.display_cost_per_unit,
    budget: r.within_budget ? green("✓") : red("✗"),
  }));

  println(
    table(
      [
        {
          key: "n",
          header: "#",
          align: "right",
          format: (v) => orange(String(v)),
        },
        { key: "tool", header: "Tool" },
        { key: "model", header: "Model" },
        { key: "strategy", header: "Strategy" },
        { key: "plan", header: "Plan" },
        { key: "res", header: "Res" },
        {
          key: "total",
          header: "$/mo",
          align: "right",
          format: (v) => money(v),
        },
        { key: "per", header: "$/unit", align: "right" },
        { key: "budget", header: "✓", align: "center" },
      ],
      rows,
    ),
  );

  println();
  println(dim(`${result.data.total_considered || 0} options considered.`));
  println();
}

// ---- calculate ----

async function cmdCalculate(client, args, isJson) {
  const [modelId, quantity, accessType, resolutionTier, billingCycle] = args;
  if (!modelId || !quantity || !accessType) {
    printError(
      "Usage: scopeful calculate <model-slug> <quantity> <access-type> [resolution-tier] [billing-cycle]",
    );
    process.exit(1);
  }

  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
    printError(`Quantity must be a positive integer. Got: "${quantity}"`);
    process.exit(1);
  }

  const params = {
    modelId,
    quantity: qty,
    accessType,
  };
  if (resolutionTier) params.resolutionTier = resolutionTier;
  if (billingCycle) params.billingCycle = billingCycle;

  if (!["api", "ui", "node"].includes(accessType)) {
    printError(
      `Access type must be one of: api, ui, node. Got: "${accessType}"`,
    );
    process.exit(1);
  }

  const result = await callMcp(client, "calculate_pricing", params, 30000);

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (!result?.data) {
    printError("No pricing data returned. Check the model slug and try again.");
    return;
  }

  await printCalculateResults(result, {
    modelId,
    quantity,
    accessType,
    resolution: resolutionTier,
  });
}

async function printCalculateResults(
  result,
  { modelId, quantity, accessType, resolution },
) {
  const data = result.data;

  println();
  println(
    section(
      `Pricing for ${quantity} × ${modelId} via ${accessType}${resolution ? ` @ ${resolution}` : ""}`,
    ),
  );
  println();

  // The response shape is the merged bundle result. It can be an array
  // of ranked results, or a single result, depending on the engine.
  const results = Array.isArray(data)
    ? data
    : data.results || data.rankings || (data.merged ? [data.merged] : [data]);
  const flat = (Array.isArray(results) ? results : [results])
    .flat(Infinity)
    .filter(Boolean);

  if (
    flat.length === 0 ||
    (flat.length === 1 && Object.keys(flat[0] || {}).length === 0)
  ) {
    printWarning("No pricing options found for this combination.");
    return;
  }

  const rows = flat.map((r, i) => ({
    n: i + 1,
    tool: r.toolName || r.tool?.name || r.tool || "—",
    plan: r.planName || r.plan || r.strategy || "—",
    strategy: r.strategy || "—",
    res: r.resolutionTier || r.resolution || "—",
    total:
      r.totalMonthlyCostUsd ?? r.est_monthly_usd ?? r.total ?? r.monthlyUsd,
    per:
      r.displayCostPerUnit ||
      r.display_cost_per_unit ||
      (r.costPerUnit ? money(r.costPerUnit) : "—"),
  }));

  println(
    table(
      [
        {
          key: "n",
          header: "#",
          align: "right",
          format: (v) => orange(String(v)),
        },
        { key: "tool", header: "Tool" },
        { key: "plan", header: "Plan" },
        { key: "strategy", header: "Strategy" },
        { key: "res", header: "Res" },
        {
          key: "total",
          header: "$/mo",
          align: "right",
          format: (v) => money(v),
        },
        { key: "per", header: "$/unit", align: "right" },
      ],
      rows,
    ),
  );

  const top = flat[0];
  if (top?.notes?.length > 0) {
    println();
    println(bold("Notes:"));
    for (const note of top.notes) {
      println(`  ${orange("•")} ${note}`);
    }
  }

  println();
}

// ---- list-tools ----

async function cmdListTools(client, args, isJson) {
  const flags = parseFlags(args);
  const params = {};
  if (flags.category) params.category = flags.category;
  if (flags.limit) params.limit = Number(flags.limit);

  const result = await callMcp(client, "list_tools", params);

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (!result?.data?.tools?.length) {
    printWarning("No tools found.");
    return;
  }

  const tools = result.data.tools;
  const total = result.data.total ?? tools.length;

  println();
  println(
    section(
      `Tools${params.category ? ` (${params.category})` : ""} — ${total} total`,
    ),
  );
  println();

  const rows = tools.map((t, i) => ({
    n: i + 1,
    name: t.name,
    slug: t.slug,
    categories: (t.categories || []).join(", "),
    access: (t.accessTypes || []).join(", ") || "—",
    pricing: t.pricingModelType,
    free: t.hasFreeTier ? green("yes") : dim("no"),
    from: t.startingPriceMonthlyUsd,
  }));

  println(
    table(
      [
        {
          key: "n",
          header: "#",
          align: "right",
          format: (v) => orange(String(v)),
        },
        { key: "name", header: "Tool" },
        { key: "slug", header: "Slug" },
        { key: "categories", header: "Categories" },
        { key: "access", header: "Access" },
        { key: "pricing", header: "Pricing" },
        { key: "free", header: "Free", align: "center" },
        {
          key: "from",
          header: "From $/mo",
          align: "right",
          format: (v) => money(v),
        },
      ],
      rows,
    ),
  );
  println();
  println(
    dim(`Run `) +
      orange("scopeful get-tool <slug>") +
      dim(" for full details on any tool."),
  );
  println();
}

// ---- list-models ----

async function cmdListModels(client, args, isJson) {
  const flags = parseFlags(args);
  const params = {};
  if (flags.type) params.type = flags.type;
  if (flags.kind) params.kind = flags.kind;
  if (flags.provider) params.provider = flags.provider;
  if (flags.limit) params.limit = Number(flags.limit);

  const result = await callMcp(client, "list_models", params);

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (!result?.data?.models?.length) {
    printWarning("No models found.");
    return;
  }

  const models = result.data.models;
  const total = result.data.total ?? models.length;

  println();
  println(
    section(
      `Models${params.type ? ` (${params.type})` : ""}${params.kind ? ` [${params.kind}]` : ""} — ${total} total`,
    ),
  );
  println();

  const rows = models.map((m, i) => ({
    n: i + 1,
    name: m.name,
    slug: m.slug,
    type: m.type,
    kind: m.kind,
    provider: m.provider || "—",
    tools: m.platformModelCount || 0,
  }));

  println(
    table(
      [
        {
          key: "n",
          header: "#",
          align: "right",
          format: (v) => orange(String(v)),
        },
        { key: "name", header: "Model" },
        { key: "slug", header: "Slug" },
        { key: "type", header: "Type" },
        { key: "kind", header: "Kind" },
        { key: "provider", header: "Provider" },
        { key: "tools", header: "Tools", align: "right" },
      ],
      rows,
    ),
  );
  println();
  println(
    dim(`Run `) +
      orange("scopeful calculate <model-slug> <qty> <access>") +
      dim(" for exact pricing."),
  );
  println();
}

// ---- compare (FIXED: now requires modelId as first arg) ----

async function cmdCompare(client, args, isJson) {
  const flags = parseFlags(args);
  const posArgs = args.filter((a) => !a.startsWith("--"));

  // New syntax: compare <model-slug> <tool1> <tool2> [tool3] <quantity> <access-type> [--resolution <tier>]
  if (posArgs.length < 5) {
    printError(
      "Usage: scopeful compare <model-slug> <tool1> <tool2> [tool3] <quantity> <access-type> [--resolution <tier>]",
    );
    process.exit(1);
  }

  const modelId = posArgs[0];
  const toolSlugs = posArgs.slice(1, posArgs.length - 2);
  const quantity = posArgs[posArgs.length - 2];
  const accessType = posArgs[posArgs.length - 1];
  const resolution = flags.resolution || flags.resolutionTier;

  if (toolSlugs.length < 2 || toolSlugs.length > 3) {
    printError("compare requires 2 or 3 tool slugs.");
    process.exit(1);
  }

  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty < 1) {
    printError("Quantity must be a positive integer.");
    process.exit(1);
  }

  const params = { modelId, toolSlugs, quantity: qty, accessType };
  if (resolution) params.resolutionTier = resolution;

  const result = await callMcp(client, "compare_tools", params, 30000);

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (!result?.data) {
    println();
    if (result?.error) {
      printError(result.error);
    } else {
      printError("No comparison data returned.");
    }
    println();
    return;
  }

  println();
  println(
    section(
      `Comparison: ${qty} × ${modelId} via ${accessType} on ${toolSlugs.join(", ")}`,
    ),
  );
  println();

  await printCalculateResults(result, {
    modelId,
    quantity: qty,
    accessType,
    resolution,
  });
}

// ---- get-tool ----

async function cmdGetTool(client, args, isJson) {
  const slug = args[0];
  if (!slug) {
    printError("Usage: scopeful get-tool <slug>");
    process.exit(1);
  }

  const result = await callMcp(client, "get_tool", { slug });

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  const summary = result?.data;
  if (!summary) {
    if (result?.error) {
      printError(result.error);
    } else {
      printError(`Tool "${slug}" not found.`);
    }
    return;
  }

  println();
  println(section(`${summary.name} (${summary.slug})`));
  println();

  println(
    keyValue([
      ["Categories", (summary.categories || []).join(", ") || "—"],
      ["Pricing", summary.pricingModelType || "—"],
      ["Access", (summary.accessTypes || []).join(", ") || "—"],
      ["Free tier", summary.hasFreeTier ? green("yes") : dim("no")],
      ["Last updated", summary.lastUpdated?.slice(0, 10) || gray("—")],
    ]),
  );

  if (summary.description) {
    println();
    println(dim(summary.description));
  }

  for (const offering of summary.offerings || []) {
    println();
    println(bold(`${offering.label} (${offering.slug})`));
    println(
      dim(`  economy: ${offering.economy} · access: ${offering.accessType}`),
    );

    if (offering.plans?.length > 0) {
      println();
      println(dim("  Plans:"));
      for (const plan of offering.plans) {
        const price = plan.priceMonthlyUsd
          ? `${money(plan.priceMonthlyUsd)}/mo`
          : "—";
        const annual = plan.priceAnnualUsd
          ? ` (${money(plan.priceAnnualUsd)}/yr)`
          : "";
        const credits = plan.creditsIncluded
          ? ` · ${plan.creditsIncluded} credits`
          : plan.unlimited
            ? " · unlimited"
            : "";
        println(`    ${cyan(plan.name)} ${price}${annual}${credits}`);
      }
    }

    if (offering.models?.length > 0) {
      println();
      println(dim("  Models:"));
      const modelRows = offering.models.slice(0, 10).map((m) => ({
        name: m.name,
        type: m.type,
        res: m.resolution || "—",
        price: m.usdPerGeneration
          ? `${money(m.usdPerGeneration)}/gen`
          : m.creditsPerGeneration
            ? `${m.creditsPerGeneration} cr/gen`
            : "—",
      }));
      println(
        table(
          [
            { key: "name", header: "Model" },
            { key: "type", header: "Type" },
            { key: "res", header: "Resolution" },
            { key: "price", header: "Price", align: "right" },
          ],
          modelRows,
        ),
      );
      if (offering.models.length > 10) {
        println(dim(`  ... and ${offering.models.length - 10} more`));
      }
    }

    if (offering.creditBundles?.length > 0) {
      println();
      println(dim("  Credit bundles:"));
      const bundleRows = offering.creditBundles.map((b) => ({
        credits: b.credits,
        price: money(b.priceUsd),
        per: b.credits > 0 ? `${money(b.priceUsd / b.credits)}/cr` : "—",
      }));
      println(
        table(
          [
            { key: "credits", header: "Credits", align: "right" },
            { key: "price", header: "Price", align: "right" },
            { key: "per", header: "Per credit", align: "right" },
          ],
          bundleRows,
        ),
      );
    }
  }

  if (summary.integration_skills?.length > 0) {
    println();
    println(bold("Integration skills"));
    for (const skill of summary.integration_skills) {
      println(
        `  ${orange("•")} ${cyan(skill.slug)} ${dim("—")} ${skill.title}`,
      );
      if (skill.npm_package) {
        println(`    ${dim("npm:")} ${skill.npm_package}`);
      }
    }
  }

  println();
}

// ---- retrieve-workflow ----

async function cmdRetrieveWorkflow(client, args, isJson) {
  const query = args.join(" ");
  if (!query) {
    printError("Usage: scopeful retrieve-workflow <query>");
    process.exit(1);
  }

  const result = await callMcp(client, "retrieve_workflow", { query });

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  const data = result?.data;
  if (!data) {
    printWarning("No matching workflows found.");
    return;
  }

  if (data.error === "pro_required") {
    println();
    println(section("Pro Required"));
    println();
    println(dim(data.message));
    println();
    println(bold("Matched: ") + data.matchedTitle);
    if (data.matchedExcerpt) {
      println(dim(data.matchedExcerpt));
    }
    if (data.alternatives?.length > 0) {
      println();
      println(dim("Alternatives:"));
      for (const alt of data.alternatives) {
        println(`  ${orange("•")} ${alt.title}`);
      }
    }
    println();
    return;
  }

  if (data.match) {
    println();
    println(section(data.match.title));
    println();
    if (data.match.excerpt) {
      println(dim(data.match.excerpt));
    }
    println();
    println(
      keyValue([
        ["Steps", String(data.match.stepCount || "—")],
        ["Tools", (data.match.toolsUsed || []).join(", ") || "—"],
        ["Score", String(data.match.score?.toFixed(2) || "—")],
      ]),
    );
    if (data.match.descriptionMd) {
      println();
      println(data.match.descriptionMd);
    }
    println();
    return;
  }

  // Fallback: print raw
  println(jsonFormat(result));
}

// ---- team-workflows ----

async function cmdTeamWorkflows(client, args, isJson) {
  const query = args.join(" ");
  if (!query) {
    printError("Usage: scopeful team-workflows <query>");
    process.exit(1);
  }

  const result = await callMcp(client, "team_workflows", { query });

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (result?._toolNotFound) {
    println();
    printError(
      `Tool "${result._tool}" is not available on the deployed server.`,
    );
    println(
      dim(
        "The team_workflows tool exists in the source code but hasn't been deployed to production yet. Redeploy the marketing site to enable it.",
      ),
    );
    println();
    return;
  }

  const data = result?.data;
  if (!data) {
    if (result?.error === "team_key_required") {
      printError(
        "team-workflows requires a team-scoped API key. Generate one at https://app.scopeful.org/keys with a team key.",
      );
      return;
    }
    printWarning("No matching team workflows found.");
    return;
  }

  if (data.error === "team_key_required") {
    printError(
      data.message || "team-workflows requires a team-scoped API key.",
    );
    return;
  }

  if (data.match) {
    println();
    println(section(`${data.match.title} (team)`));
    println();
    if (data.match.description) {
      println(dim(data.match.description));
    }
    println();
    println(
      keyValue([
        ["Platforms", (data.match.platformSlugs || []).join(", ") || "—"],
        ["Score", String(data.match.score?.toFixed(2) || "—")],
      ]),
    );
    if (data.match.instructions) {
      println();
      println(data.match.instructions);
    }
    println();
    return;
  }

  println(jsonFormat(result));
}

// ---- usage ----

async function cmdUsage(client, args, isJson) {
  const result = await callMcp(client, "get_usage", {});

  if (isJson) {
    println(jsonFormat(result));
    return;
  }

  if (result?._toolNotFound) {
    println();
    printError(
      `Tool "${result._tool}" is not available on the deployed server.`,
    );
    println(
      dim(
        "The get_usage tool exists in the source code but hasn't been deployed to production yet. Redeploy the marketing site to enable it.",
      ),
    );
    println();
    return;
  }

  if (result?._mcpError) {
    println();
    printError("Could not fetch usage data.");
    println(dim(result._mcpError));
    println();
    return;
  }

  if (!result) {
    println();
    printError("Could not fetch usage data.");
    println(
      dim(
        "The get_usage tool may not be available on the deployed server yet. If you just deployed, give it a minute and try again.",
      ),
    );
    println();
    return;
  }

  const data = result.data;
  const p = data?.personal;
  const t = data?.team;

  println();
  println(section("MCP Usage"));
  println();

  println(
    keyValue([
      [
        "Period",
        `${data?.periodStart?.slice(0, 10) || "?"} (${data?.daysUntilReset ?? "?"} days until reset)`,
      ],
    ]),
  );

  if (p) {
    println();
    println(bold("Personal"));
    println(
      keyValue([
        [
          "Calls",
          `${p.callsThisPeriod} / ${p.quota} (${p.remaining} remaining)`,
        ],
        ["Days until reset", String(p.daysUntilReset ?? "—")],
      ]),
    );
    if (p.byTool && Object.keys(p.byTool).length > 0) {
      println();
      const toolRows = Object.entries(p.byTool)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .map(([name, count]) => ({ name, count }));
      println(
        table(
          [
            { key: "name", header: "Tool" },
            { key: "count", header: "Calls", align: "right" },
          ],
          toolRows,
        ),
      );
    }
  }

  if (t) {
    println();
    println(bold(`Team: ${t.teamId}`));
    println(
      keyValue([
        [
          "Calls",
          `${t.callsThisPeriod} / ${t.quota} (${t.remaining} remaining)`,
        ],
        ["Days until reset", String(t.daysUntilReset ?? "—")],
        ["Seats", `${t.seatsUsed ?? 0} / ${t.seatsTotal ?? "?"} used`],
      ]),
    );
    if (t.byTool && Object.keys(t.byTool).length > 0) {
      println();
      const toolRows = Object.entries(t.byTool)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .map(([name, count]) => ({ name, count }));
      println(
        table(
          [
            { key: "name", header: "Tool" },
            { key: "count", header: "Calls", align: "right" },
          ],
          toolRows,
        ),
      );
    }
  }

  println();
}
