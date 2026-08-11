/**
 * Interactive REPL for the Scopeful CLI.
 *
 * Opened by `scopeful` with no arguments. Maintains a single MCP client
 * connection for the session. Supports / commands with a live autocomplete
 * dropdown (type `/` to see all commands, arrow keys to navigate, Tab to
 * complete), numbered selections (context-aware from the last list), and
 * basic keyword matching for natural-language input.
 *
 * State:
 *   context.lastList — { type, items, params } from the most recent
 *     list-style command. When the user types a number, we look up
 *     the item here and show its details.
 *
 * Exit: /quit, /exit, Ctrl+C, Ctrl+D, or process exit.
 */

import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import {
  bold,
  dim,
  orange,
  gray,
  red,
  green,
  yellow,
  cyan,
  error as _errStyle,
  success as _okStyle,
  money,
  table,
  section,
  _numberedList,
  keyValue,
  println,
  printError,
  _printSuccess,
  printWarning,
  json as jsonFormat,
} from "./format.mjs";

const VERSION = "1.6.0";

// Command catalog for autocomplete. Order matters — first match wins for
// ambiguous prefixes. Description is shown next to the command in the
// dropdown so users know what each one does.
const COMMANDS = [
  { cmd: "/help", desc: "show all commands" },
  { cmd: "/clear", desc: "clear the screen" },
  { cmd: "/tools", desc: "browse AI tools  (e.g. /tools --category image)" },
  { cmd: "/tool", desc: "show details for a tool  (/tool <slug|number>)" },
  { cmd: "/models", desc: "browse AI models  (e.g. /models nano)" },
  { cmd: "/model", desc: "show details for a model  (/model <slug|number>)" },
  { cmd: "/recommend", desc: "guided: cheapest option for a goal" },
  { cmd: "/calculate", desc: "guided: exact cost for a model + volume" },
  { cmd: "/compare", desc: "guided: side-by-side tool pricing" },
  { cmd: "/search", desc: "search across tools and models" },
  { cmd: "/usage", desc: "your MCP usage this month" },
  { cmd: "/boards", desc: "list your workspace boards" },
  { cmd: "/board", desc: "get a board by name" },
  { cmd: "/images", desc: "search saved reference images" },
  { cmd: "/prompts", desc: "search saved prompts" },
  { cmd: "/history", desc: "generation job history" },
  { cmd: "/status", desc: "auth + setup state" },
  { cmd: "/json", desc: "re-print last result as raw JSON" },
  { cmd: "/quit", desc: "exit the REPL" },
];

const OUTPUT_TYPES = [
  { value: "image", label: "Image generation" },
  { value: "video", label: "Video generation" },
  { value: "music", label: "Music generation" },
];

const ACCESS_TYPES = [
  { value: "api", label: "API (programmatic / app integration)" },
  { value: "ui", label: "UI (web interface, manual use)" },
  { value: "node", label: "Node (agent execution)" },
];

const _CATEGORIES = ["image", "video", "music", "multi", "editing", "3d"];
const _KINDS = ["generation", "upscale", "edit", "voice"];
const _RESOLUTIONS = ["1K", "2K", "3K", "4K", "480p", "540p", "720p", "1080p"];

/**
 * Start the interactive REPL. The caller passes a connected MCP client
 * and a close function. We don't manage the client lifecycle here.
 */
export async function startInteractive({ client, close }) {
  const context = {
    lastList: null, // { type: "tools"|"models", items: [...], params: {...} }
    lastResult: null, // { type, data } from the last data command
  };

  printBanner();

  // Handle Ctrl+C gracefully at the process level
  let sigintCount = 0;
  const onSigint = () => {
    sigintCount++;
    if (sigintCount >= 2) {
      println();
      println(dim("Goodbye."));
      if (close) close().catch(() => {});
      process.exit(0);
    }
    println();
    println(dim("Press Ctrl+C again to exit, or type /quit."));
    writePrompt();
  };
  process.on("SIGINT", onSigint);

  while (true) {
    let line;
    try {
      line = await readLineWithAutocomplete(buildPrompt(), COMMANDS);
    } catch {
      // EOF (Ctrl+D) or stdin closed
      break;
    }
    // Reset Ctrl+C counter on any successful read
    sigintCount = 0;
    const input = line.trim();
    if (!input) continue;

    try {
      const shouldExit = await handleInput(input, { client, context });
      if (shouldExit) break;
    } catch (e) {
      printError(e?.message ?? String(e));
    }
  }

  process.removeListener("SIGINT", onSigint);
  println();
  println(dim("Goodbye."));
  if (close) await close();
}

function buildPrompt() {
  return `${orange("scopeful")}${gray("> ")}`;
}

function writePrompt() {
  process.stdout.write(buildPrompt());
}

/**
 * Read a line of input with a live autocomplete dropdown.
 *
 * When the buffer starts with `/`, shows matching commands below the input
 * line. Arrow keys navigate, Tab completes, Enter submits, Escape closes
 * the dropdown. Ctrl+C returns null. Ctrl+D returns null.
 *
 * Falls back to a plain readline question when stdin is not a TTY.
 *
 * @param {string} promptText — e.g. "scopeful> "
 * @param {Array<{cmd: string, desc: string}>} commands — command catalog
 * @returns {Promise<string|null>} — the entered line, or null on cancel
 */
async function readLineWithAutocomplete(promptText, commands) {
  if (!stdin.isTTY) {
    // Non-TTY fallback — no autocomplete, no raw mode
    const rl = createInterface({
      input: stdin,
      output: stdout,
      terminal: false,
    });
    return new Promise((resolve) => {
      rl.question(promptText, (answer) => {
        rl.close();
        resolve(answer);
      });
    });
  }

  const { emitKeypressEvents } = await import("node:readline");
  emitKeypressEvents(stdin);

  return new Promise((resolve) => {
    let buffer = "";
    let cursorPos = 0;
    let dropdownIndex = 0;
    let matches = [];
    let dropdownVisible = false;
    let closed = false;

    function cleanup() {
      if (closed) return;
      closed = true;
      try {
        stdin.setRawMode(false);
      } catch {
        // ignore
      }
      stdin.removeListener("keypress", onKeypress);
    }

    function updateMatches() {
      if (buffer.startsWith("/") && buffer.length > 0) {
        const q = buffer.toLowerCase();
        matches = commands.filter((c) => c.cmd.toLowerCase().startsWith(q));
        dropdownVisible = matches.length > 0;
        dropdownIndex = 0;
      } else if (buffer === "/") {
        matches = [...commands];
        dropdownVisible = true;
        dropdownIndex = 0;
      } else {
        matches = [];
        dropdownVisible = false;
      }
    }

    function render() {
      // Erase dropdown lines (if any) then redraw input + dropdown.
      // We track the last dropdown height so we can erase it cleanly.
      render._lastHeight = render._lastHeight || 0;
      if (render._lastHeight > 0) {
        // Move down to the end of the previous dropdown, then clear
        process.stdout.write(`\x1b[${render._lastHeight}B`);
        process.stdout.write("\x1b[J");
        // Move back up
        process.stdout.write(`\x1b[${render._lastHeight}A`);
      }

      // Draw input line
      process.stdout.write("\r\x1b[2K");
      process.stdout.write(promptText + buffer);

      // Draw dropdown below
      if (dropdownVisible && matches.length > 0) {
        const maxCmd = Math.max(...matches.map((m) => m.cmd.length));
        process.stdout.write("\n");
        for (let i = 0; i < matches.length; i++) {
          const m = matches[i];
          const label = `  ${m.cmd.padEnd(maxCmd)}  ${dim(m.desc)}`;
          if (i === dropdownIndex) {
            // Highlight the selected row with a colored block
            process.stdout.write("\x1b[7m" + label + "\x1b[0m");
          } else {
            process.stdout.write(label);
          }
          if (i < matches.length - 1) process.stdout.write("\n");
        }
        render._lastHeight = matches.length;
        // Move cursor back up to the input line
        process.stdout.write(`\x1b[${matches.length}A`);
        // Move cursor to the end of the input
        process.stdout.write(`\r\x1b[${promptText.length + buffer.length}C`);
      } else {
        render._lastHeight = 0;
      }
    }

    function onKeypress(char, key) {
      if (!key) return;

      // Ctrl+C — cancel
      if (key.ctrl && key.name === "c") {
        cleanup();
        process.stdout.write("^C\n");
        resolve(null);
        return;
      }

      // Ctrl+D — EOF (only if buffer is empty)
      if (key.ctrl && key.name === "d") {
        if (buffer.length === 0) {
          cleanup();
          process.stdout.write("\n");
          resolve(null);
        }
        return;
      }

      // Enter — submit
      if (key.name === "return" || key.name === "enter") {
        cleanup();
        if (dropdownVisible && dropdownIndex >= 0 && matches[dropdownIndex]) {
          // If user has typed a prefix that matches exactly, keep what they
          // typed. Otherwise, accept the highlighted suggestion.
          const exact = matches.find(
            (m) => m.cmd.toLowerCase() === buffer.toLowerCase(),
          );
          if (!exact) {
            buffer = matches[dropdownIndex].cmd;
          }
        }
        // Clear the dropdown from screen before printing the line
        render._lastHeight = render._lastHeight || 0;
        if (render._lastHeight > 0) {
          process.stdout.write(`\x1b[${render._lastHeight}B`);
          process.stdout.write("\x1b[J");
          process.stdout.write(`\x1b[${render._lastHeight}A`);
        }
        process.stdout.write("\r\x1b[2K");
        process.stdout.write(promptText + buffer + "\n");
        resolve(buffer);
        return;
      }

      // Tab — autocomplete
      if (key.name === "tab") {
        if (dropdownVisible && matches.length > 0) {
          buffer = matches[dropdownIndex].cmd;
          cursorPos = buffer.length;
          updateMatches();
          render();
        }
        return;
      }

      // Escape — close dropdown
      if (key.name === "escape") {
        if (dropdownVisible) {
          dropdownVisible = false;
          render();
        }
        return;
      }

      // Arrow up — navigate dropdown
      if (key.name === "up") {
        if (dropdownVisible && matches.length > 0) {
          dropdownIndex = (dropdownIndex - 1 + matches.length) % matches.length;
          render();
        }
        return;
      }

      // Arrow down — navigate dropdown
      if (key.name === "down") {
        if (dropdownVisible && matches.length > 0) {
          dropdownIndex = (dropdownIndex + 1) % matches.length;
          render();
        }
        return;
      }

      // Backspace
      if (key.name === "backspace") {
        if (cursorPos > 0) {
          buffer = buffer.slice(0, cursorPos - 1) + buffer.slice(cursorPos);
          cursorPos--;
          updateMatches();
          render();
        }
        return;
      }

      // Home / End — jump to start/end (less critical but nice to have)
      if (key.name === "home") {
        cursorPos = 0;
        render();
        return;
      }
      if (key.name === "end") {
        cursorPos = buffer.length;
        render();
        return;
      }

      // Left / Right arrows — move cursor
      if (key.name === "left") {
        if (cursorPos > 0) {
          cursorPos--;
          render();
        }
        return;
      }
      if (key.name === "right") {
        if (cursorPos < buffer.length) {
          cursorPos++;
          render();
        }
        return;
      }

      // Printable character
      if (char && !key.ctrl && !key.meta) {
        buffer = buffer.slice(0, cursorPos) + char + buffer.slice(cursorPos);
        cursorPos++;
        updateMatches();
        render();
      }
    }

    stdin.setRawMode(true);
    stdin.on("keypress", onKeypress);
    process.stdout.write(promptText);
  });
}

function printBanner() {
  println();
  println(bold("Scopeful CLI ") + dim(`v${VERSION}`));
  println(dim("AI pricing intelligence in your terminal"));
  println();
  println(`  ${orange("/")}help            ${dim("show all commands")}`);
  println(`  ${orange("/")}tools           ${dim("browse AI tools")}`);
  println(`  ${orange("/")}models          ${dim("browse AI models")}`);
  println(
    `  ${orange("/")}recommend       ${dim("find the cheapest option for a goal")}`,
  );
  println(
    `  ${orange("/")}calculate       ${dim("exact cost for a model + volume")}`,
  );
  println(
    `  ${orange("/")}compare         ${dim("side-by-side tool pricing")}`,
  );
  println(
    `  ${orange("/")}usage           ${dim("your MCP usage this month")}`,
  );
  println(`  ${orange("/")}boards          ${dim("list your workspace boards")}`);
  println(`  ${orange("/")}board           ${dim("get a board by name")}`);
  println(`  ${orange("/")}images          ${dim("search reference images")}`);
  println(`  ${orange("/")}prompts         ${dim("search saved prompts")}`);
  println(`  ${orange("/")}history         ${dim("generation job history")}`);
  println(`  ${orange("/")}quit            ${dim("exit")}`);
  println();
  println(
    dim("Or type a keyword: ") +
      orange("image") +
      dim(", ") +
      orange("video") +
      dim(", ") +
      orange("cheapest") +
      dim(", ") +
      orange("compare") +
      dim("..."),
  );
  println();
}

async function handleInput(input, { client, context }) {
  if (
    input === "/quit" ||
    input === "/exit" ||
    input === "quit" ||
    input === "exit"
  ) {
    return true;
  }

  if (input === "/help" || input === "help" || input === "?") {
    printHelp();
    return false;
  }

  if (input === "/clear" || input === "clear") {
    process.stdout.write("\x1b[2J\x1b[H");
    return false;
  }

  // Numbered selection from last list
  if (/^\d+$/.test(input) && context.lastList) {
    return await handleSelection(input, { client, context });
  }

  if (input.startsWith("/")) {
    return await handleCommand(input, { client, context });
  }

  return await handleNaturalLanguage(input, { client, context });
}

function printHelp() {
  println();
  println(section("Commands"));
  println();
  println(
    `  ${orange("/")}help                          ${dim("show this help")}`,
  );
  println(
    `  ${orange("/")}clear                         ${dim("clear the screen")}`,
  );
  println();
  println(section("Browse"));
  println();
  println(
    `  ${orange("/")}tools [--category <cat>]      ${dim("list tools (e.g. --category image)")}`,
  );
  println(
    `  ${orange("/")}tool <slug|number>            ${dim("show full details for a tool")}`,
  );
  println(
    `  ${orange("/")}models [--type <t>] [--kind <k>]  ${dim("list models")}`,
  );
  println(
    `  ${orange("/")}model <slug|number>           ${dim("show details for a model")}`,
  );
  println();
  println(section("Discover"));
  println();
  println(
    `  ${orange("/")}recommend                     ${dim("guided: cheapest option for a goal")}`,
  );
  println(
    `  ${orange("/")}calculate                     ${dim("guided: exact cost for a model + volume")}`,
  );
  println(
    `  ${orange("/")}compare                       ${dim("guided: side-by-side tool pricing")}`,
  );
  println(
    `  ${orange("/")}search <query>                ${dim("search tools + models by name")}`,
  );
  println();
  println(section("Account"));
  println();
  println(
    `  ${orange("/")}usage                         ${dim("your MCP usage this month")}`,
  );
  println(
    `  ${orange("/")}boards                        ${dim("list your workspace boards")}`,
  );
  println(
    `  ${orange("/")}board <name>                  ${dim("get a board with all items")}`,
  );
  println(
    `  ${orange("/")}images [query]                ${dim("search saved reference images")}`,
  );
  println(
    `  ${orange("/")}prompts [query]               ${dim("search saved prompts")}`,
  );
  println(
    `  ${orange("/")}history                       ${dim("generation job history")}`,
  );
  println(
    `  ${orange("/")}status                        ${dim("auth + setup state")}`,
  );
  println();
  println(section("Tips"));
  println();
  println(
    `  ${dim("•")}  After ${orange("/")}tools or ${orange("/")}models, type a number to see details`,
  );
  println(
    `  ${dim("•")}  After ${orange("/")}recommend, type a number to see full pricing`,
  );
  println(`  ${dim("•")}  Ctrl+C to cancel a prompt, Ctrl+D to exit`);
  println(
    `  ${dim("•")}  Run ${orange("scopeful <command>")} from outside the REPL for JSON output`,
  );
  println();
}

/**
 * Handle a / command.
 */
async function handleCommand(input, { client, context }) {
  const [cmd, ...rest] = input.slice(1).split(/\s+/);
  const args = rest.join(" ");

  switch (cmd) {
    case "tools":
      return await cmdTools(args, { client, context });
    case "tool":
      return await cmdTool(args, { client, context });
    case "models":
      return await cmdModels(args, { client, context });
    case "model":
      return await cmdModel(args, { client, context });
    case "recommend":
      return await cmdRecommend({ client, context });
    case "calc":
    case "calculate":
      return await cmdCalculate({ client, context });
    case "compare":
      return await cmdCompare({ client, context });
    case "search":
      return await cmdSearch(args, { client, context });
    case "usage":
      return await cmdUsage({ client });
    case "boards":
      return await cmdBoards({ client });
    case "board":
      return await cmdBoard(args, { client });
    case "images":
      return await cmdImages(args, { client });
    case "prompts":
      return await cmdPrompts(args, { client });
    case "history":
      return await cmdHistory(args, { client });
    case "status":
      return await cmdStatus();
    case "json":
      // Toggle raw JSON output for last result
      if (context.lastResult) {
        println(jsonFormat(context.lastResult.data));
      } else {
        printWarning("No previous result to show as JSON.");
      }
      return false;
    default:
      printError(
        `Unknown command: /${cmd}. Type /help for available commands.`,
      );
      return false;
  }
}

/**
 * Handle a numbered selection from the last list.
 */
async function handleSelection(input, { client, context }) {
  const idx = parseInt(input, 10) - 1;
  const { lastList } = context;
  if (!lastList) {
    printWarning("No list to select from. Run /tools or /models first.");
    return false;
  }
  if (idx < 0 || idx >= lastList.items.length) {
    printError(`Invalid selection. Choose 1–${lastList.items.length}.`);
    return false;
  }
  const item = lastList.items[idx];

  if (lastList.type === "tools") {
    return await showToolDetails(item, { client, context });
  }
  if (lastList.type === "models") {
    return await showModelDetails(item, { client, context });
  }
  if (lastList.type === "recommendations") {
    return await showRecommendationDetails(item);
  }
  if (lastList.type === "search") {
    if (item.kind === "tool") {
      return await showToolDetails(item.item, { client, context });
    }
    if (item.kind === "model") {
      return await showModelDetails(item.item, { client, context });
    }
  }
  return false;
}

/**
 * Handle natural language input via simple keyword matching.
 */
async function handleNaturalLanguage(input, { client, context }) {
  const lower = input.toLowerCase();

  // Image/video/music → offer choices
  if (/\b(image|video|music|audio|3d|model)\b/.test(lower)) {
    return await suggestDiscovery(lower, { client, context });
  }

  // Recommend / cheapest / best
  if (/\b(recommend|cheapest|cheaper|best|find|discover)\b/.test(lower)) {
    return await cmdRecommend({ client, context });
  }

  // Calculate / cost / price
  if (/\b(calculat|cost|price|pricing|how much|expens)\b/.test(lower)) {
    return await cmdCalculate({ client, context });
  }

  // Compare
  if (/\b(compar|versus|vs\.?|side.by.side)\b/.test(lower)) {
    return await cmdCompare({ client, context });
  }

  // Usage / stats
  if (/\b(usage|stat|quota|calls|how many)\b/.test(lower)) {
    return await cmdUsage({ client });
  }

  // Status / auth
  if (/\b(status|auth|login|logged|whoami|who am i)\b/.test(lower)) {
    return await cmdStatus();
  }

  // Help
  if (/\b(help|what|how|commands|options)\b/.test(lower)) {
    printHelp();
    return false;
  }

  println(dim(`Not sure what you meant by "${input}". Try one of:`));
  println(
    `  ${orange("/")}recommend    ${dim("find the cheapest tool for a goal")}`,
  );
  println(
    `  ${orange("/")}calculate    ${dim("exact cost for a model + volume")}`,
  );
  println(`  ${orange("/")}compare      ${dim("side-by-side tool pricing")}`);
  println(`  ${orange("/")}tools        ${dim("browse the tool catalog")}`);
  println(`  ${orange("/")}models       ${dim("browse the model catalog")}`);
  println(`  ${orange("/")}help         ${dim("all commands")}`);
  return false;
}

async function suggestDiscovery(input, { client, context }) {
  // If they mentioned a type, offer to start recommend with that type
  const mentionedType = OUTPUT_TYPES.find((t) => input.includes(t.value));
  if (mentionedType) {
    return await runRecommend({
      client,
      context,
      prefilled: { outputType: mentionedType.value },
    });
  }
  // Otherwise, just list the relevant catalog
  if (input.includes("model")) {
    return await cmdModels("", { client, context });
  }
  if (
    input.includes("image") ||
    input.includes("video") ||
    input.includes("music") ||
    input.includes("audio")
  ) {
    const cat = ["image", "video", "music", "audio"].find((c) =>
      input.includes(c),
    );
    return await cmdTools(`--category ${cat === "audio" ? "music" : cat}`, {
      client,
      context,
    });
  }
  return false;
}

// ---- /tools ----

function parseFlags(input) {
  const flags = {};
  const re = /--(\w+)\s+("([^"]*)"|'([^']*)'|(\S+))/g;
  let m;
  while ((m = re.exec(input)) !== null) {
    flags[m[1]] = m[3] ?? m[4] ?? m[5];
  }
  return flags;
}

async function cmdTools(args, { client, context }) {
  const flags = parseFlags(args || "");
  // Pull out any non-flag tokens as a search query (e.g. `/tools flux`).
  const searchTokens = (args || "")
    .split(/\s+/)
    .filter((t) => t && !t.startsWith("--"));
  const search = searchTokens.join(" ").trim().toLowerCase();
  const params = { limit: 50 };
  if (flags.category) params.category = flags.category;
  if (flags.limit) params.limit = Number(flags.limit);

  const result = await callTool(client, "list_tools", params);
  if (!result?.data?.tools?.length) {
    printWarning("No tools found.");
    return false;
  }

  let tools = result.data.tools;
  const serverTotal = result.data.total ?? tools.length;

  if (search) {
    const before = tools.length;
    tools = tools.filter((t) => {
      const haystack =
        `${t.name} ${t.slug} ${(t.categories || []).join(" ")}`.toLowerCase();
      return haystack.includes(search);
    });
    if (tools.length === 0) {
      println();
      printWarning(
        `No tools matching "${search}" in this page of ${before}. Try --category image, --category video, or --category music.`,
      );
      println();
      return false;
    }
  }

  println();
  println(
    section(
      `Tools${search ? ` matching "${search}"` : ""}${params.category ? ` (${params.category})` : ""}`,
    ),
  );
  println();

  const rows = tools.map((t, i) => ({
    n: i + 1,
    name: t.name,
    categories: (t.categories || []).join(", "),
    access: (t.accessTypes || []).join(", ") || "—",
    free: t.hasFreeTier ? green("yes") : dim("no"),
    from: money(t.startingPriceMonthlyUsd),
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
        { key: "categories", header: "Categories" },
        { key: "access", header: "Access" },
        { key: "free", header: "Free", align: "center" },
        { key: "from", header: "From $/mo", align: "right" },
      ],
      rows,
    ),
  );

  println();
  const showing = `Showing ${rows.length} of ${serverTotal}`;
  println(
    dim(`${showing} tool${serverTotal === 1 ? "" : "s"}. `) +
      orange("/tools <search>") +
      dim(" to filter, e.g. ") +
      orange("/tools flux") +
      dim("."),
  );
  println();

  context.lastList = { type: "tools", items: tools, params };
  context.lastResult = { type: "tools", data: result };
  return false;
}

async function cmdTool(args, { client, context }) {
  const slug = (args || "").trim();
  if (!slug) {
    // Try last list
    if (context.lastList?.type === "tools") {
      printWarning("Type a number from the last /tools list, or /tool <slug>.");
      return false;
    }
    printWarning("Usage: /tool <slug-or-number>");
    return false;
  }

  // If it's a number, resolve from last list
  let resolvedSlug = slug;
  if (/^\d+$/.test(slug) && context.lastList?.type === "tools") {
    const idx = parseInt(slug, 10) - 1;
    if (idx >= 0 && idx < context.lastList.items.length) {
      resolvedSlug = context.lastList.items[idx].slug;
    }
  }

  const result = await callTool(client, "get_tool", { slug: resolvedSlug });
  if (!result) {
    printError(`Tool "${resolvedSlug}" not found.`);
    return false;
  }

  return await showToolDetails(result, { client, context });
}

async function showToolDetails(data, { _client, context }) {
  // data may be the wrapped response (has .data) or the raw summary (from get_tool)
  const summary = data?.data ?? data;

  if (summary?.error) {
    printError(summary.error);
    return false;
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
    println(dim(wrapText(summary.description, 80)));
  }

  // Offerings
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

  // Integration skills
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

  context.lastResult = { type: "tool", data };
  println();
  return false;
}

// ---- /models ----

async function cmdModels(args, { client, context }) {
  const flags = parseFlags(args || "");
  // Pull out any non-flag tokens as a search query (e.g. `/models nano`).
  const searchTokens = (args || "")
    .split(/\s+/)
    .filter((t) => t && !t.startsWith("--"));
  const search = searchTokens.join(" ").trim().toLowerCase();
  const params = { limit: 50 };
  if (flags.type) params.type = flags.type;
  if (flags.kind) params.kind = flags.kind;
  if (flags.provider) params.provider = flags.provider;
  if (flags.limit) params.limit = Number(flags.limit);

  const result = await callTool(client, "list_models", params);
  if (!result?.data?.models?.length) {
    printWarning("No models found.");
    return false;
  }

  let models = result.data.models;
  const serverTotal = result.data.total ?? models.length;

  // Client-side filter by name / provider / slug substring. Cheap because
  // we already pulled a page of results; for the full 522 set the user
  // can narrow with --type / --kind / --provider flags.
  if (search) {
    const before = models.length;
    models = models.filter((m) => {
      const haystack = `${m.name} ${m.provider ?? ""} ${m.slug}`.toLowerCase();
      return haystack.includes(search);
    });
    if (models.length === 0) {
      println();
      printWarning(
        `No models matching "${search}" in this page of ${before}. Try --type image, --kind generation, or --provider <name>.`,
      );
      println();
      return false;
    }
  }

  println();
  println(
    section(
      `Models${search ? ` matching "${search}"` : ""}${params.type ? ` (${params.type})` : ""}${params.kind ? ` [${params.kind}]` : ""}`,
    ),
  );
  println();

  const rows = models.map((m, i) => ({
    n: i + 1,
    name: m.name,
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
        { key: "type", header: "Type" },
        { key: "kind", header: "Kind" },
        { key: "provider", header: "Provider" },
        { key: "tools", header: "Tools", align: "right" },
      ],
      rows,
    ),
  );

  println();
  const showing = `Showing ${rows.length} of ${serverTotal}`;
  println(
    dim(`${showing} model${serverTotal === 1 ? "" : "s"}. `) +
      orange("/models <search>") +
      dim(" to filter, e.g. ") +
      orange("/models nano") +
      dim("."),
  );
  println();

  context.lastList = { type: "models", items: models, params };
  context.lastResult = { type: "models", data: result };
  return false;
}

async function cmdModel(args, { client, context }) {
  const slug = (args || "").trim();
  if (!slug) {
    printWarning("Usage: /model <slug-or-number>");
    return false;
  }

  if (/^\d+$/.test(slug) && context.lastList?.type === "models") {
    const idx = parseInt(slug, 10) - 1;
    if (idx >= 0 && idx < context.lastList.items.length) {
      return await runCalculate({
        client,
        modelId: context.lastList.items[idx].slug,
      });
    }
  }

  return await runCalculate({ client, modelId: slug });
}

async function showModelDetails(model, { _client, _context }) {
  println();
  println(section(`${model.name} (${model.slug})`));
  println();
  println(
    keyValue([
      ["Type", model.type],
      ["Kind", model.kind],
      ["Provider", model.provider || "—"],
      ["ID", model.id],
      ["Tools supporting", String(model.platformModelCount || 0)],
    ]),
  );
  println();
  println(
    dim(`Try: ${orange(`/calculate ${model.slug} 100 api`)} to see pricing`),
  );
  println();
  return false;
}

// ---- /recommend ----

async function cmdRecommend({ client, context }) {
  const outputType = await promptChoice(
    "What do you want to generate?",
    OUTPUT_TYPES,
  );
  if (!outputType) return false;

  const accessType = await promptChoice(
    "How will you access it?",
    ACCESS_TYPES,
  );
  if (!accessType) return false;

  const volumeStr = await promptInput("How many per month?");
  if (!volumeStr) {
    printWarning("Cancelled.");
    return false;
  }
  const volume = parseInt(volumeStr, 10);
  if (!Number.isFinite(volume) || volume < 1) {
    printError("Volume must be a positive integer.");
    return false;
  }

  const budgetStr = await promptInput(
    "Monthly budget in USD? (press Enter to skip)",
  );
  const budget = budgetStr ? Number(budgetStr) : undefined;

  return await runRecommend({
    client,
    context,
    prefilled: { outputType, accessType, volume, budget },
  });
}

async function runRecommend({ client, context, prefilled = {} }) {
  const params = {
    outputType: prefilled.outputType,
    accessType: prefilled.accessType,
    volume: prefilled.volume,
  };
  if (prefilled.kind) params.kind = prefilled.kind;
  if (prefilled.resolution) params.resolutionTier = prefilled.resolution;
  if (prefilled.billingCycle) params.billingCycle = prefilled.billingCycle;
  if (prefilled.budget) params.maxMonthlyUsd = prefilled.budget;
  if (prefilled.useCase) params.useCase = prefilled.useCase;

  const spinner = startSpinner("Finding the cheapest options...");

  let result;
  try {
    result = await callTool(client, "recommend_tool", params, 30000);
  } finally {
    stopSpinner(spinner);
  }

  if (!result?.data?.recommendations?.length) {
    println();
    printWarning("No matching options found. Try different filters.");
    println();
    return false;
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
  println(
    dim(
      `${result.data.total_considered || 0} options considered. Type a number for full details.`,
    ),
  );
  println();

  context.lastList = { type: "recommendations", items: recs, params };
  context.lastResult = { type: "recommend", data: result };
  return false;
}

async function showRecommendationDetails(rec) {
  println();
  println(section(`${rec.tool.name} — ${rec.model.name}`));
  println();

  println(
    keyValue([
      ["Rank", `#${rec.rank}`],
      ["Tool", `${rec.tool.name} (${rec.tool.slug})`],
      ["Model", `${rec.model.name} (${rec.model.slug})`],
      ["Provider", rec.model.provider || "—"],
      ["Strategy", rec.strategy],
      ["Plan", rec.plan_name || "—"],
      ["Resolution", rec.resolution_tier || "—"],
      ["Monthly cost", money(rec.est_monthly_usd)],
      ["Per unit", rec.display_cost_per_unit || "—"],
      ["Within budget", rec.within_budget ? green("yes") : red("no")],
    ]),
  );

  if (rec.alternate_cycle_label && rec.alternate_cycle_monthly_usd != null) {
    println();
    println(
      dim(
        `  ${rec.alternate_cycle_label}: ${money(rec.alternate_cycle_monthly_usd)}/mo`,
      ),
    );
  }

  if (rec.cost_rationale) {
    println();
    println(bold("Why this cost:"));
    println(dim(`  ${wrapText(rec.cost_rationale, 76)}`));
  }

  if (rec.notes?.length > 0) {
    println();
    println(bold("Notes:"));
    for (const note of rec.notes) {
      println(`  ${orange("•")} ${wrapText(note, 76)}`);
    }
  }

  if (rec.integration_skill?.available) {
    println();
    println(bold("Integration skill:"));
    println(
      `  ${cyan(rec.integration_skill.slug)} ${dim("—")} ${rec.integration_skill.title || ""}`,
    );
    if (rec.integration_skill.npm_package) {
      println(`  ${dim("npm:")} ${rec.integration_skill.npm_package}`);
    }
    println(
      dim(
        `  Fetch via MCP: ${orange(`get_skill("${rec.integration_skill.slug}")`)}`,
      ),
    );
  }

  println();
  return false;
}

// ---- /calculate ----

async function cmdCalculate({ client, context }) {
  let modelId = await promptInput("Model slug (or number from /models)");
  if (!modelId) {
    printWarning("Cancelled.");
    return false;
  }
  if (/^\d+$/.test(modelId) && context.lastList?.type === "models") {
    const idx = parseInt(modelId, 10) - 1;
    if (idx >= 0 && idx < context.lastList.items.length) {
      modelId = context.lastList.items[idx].slug;
    }
  }

  const qtyStr = await promptInput("Quantity per month");
  if (!qtyStr) {
    printWarning("Cancelled.");
    return false;
  }
  const quantity = parseInt(qtyStr, 10);
  if (!Number.isFinite(quantity) || quantity < 1) {
    printError("Quantity must be a positive integer.");
    return false;
  }

  const accessType = (
    await promptInput("Access type? (api/ui/node)", "api")
  )?.toLowerCase();
  if (!["api", "ui", "node"].includes(accessType)) {
    printError("Access type must be api, ui, or node.");
    return false;
  }

  const resolution = await promptInput(
    "Resolution? (1K/2K/4K/720p/1080p — Enter to skip)",
  );

  return await runCalculate({
    client,
    modelId,
    quantity,
    accessType,
    resolution: resolution || undefined,
  });
}

async function runCalculate({
  client,
  modelId,
  quantity,
  accessType = "api",
  resolution,
  billingCycle,
}) {
  const params = { modelId, quantity, accessType };
  if (resolution) params.resolutionTier = resolution;
  if (billingCycle) params.billingCycle = billingCycle;

  const spinner = startSpinner(
    `Calculating cost for ${quantity} × ${modelId} via ${accessType}...`,
  );

  let result;
  try {
    result = await callTool(client, "calculate_pricing", params, 30000);
  } finally {
    stopSpinner(spinner);
  }

  if (!result?.data) {
    println();
    printError("No pricing data returned. Check the model slug and try again.");
    println();
    return false;
  }

  return await showCalculateResults(result, {
    modelId,
    quantity,
    accessType,
    resolution,
  });
}

async function showCalculateResults(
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
  // of ranked results or a single result depending on the engine.
  const results = Array.isArray(data)
    ? data
    : data.results || data.rankings || (data.merged ? [data.merged] : [data]);
  const flat = Array.isArray(results)
    ? results.flat(Infinity).filter(Boolean)
    : [results];

  if (
    flat.length === 0 ||
    (flat.length === 1 && Object.keys(flat[0] || {}).length === 0)
  ) {
    printWarning("No pricing options found for this combination.");
    return false;
  }

  // Try to render as a table — each result should have tool/plan/total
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

  // Show notes for the top result if present
  const top = flat[0];
  if (top?.notes?.length > 0) {
    println();
    println(bold("Notes:"));
    for (const note of top.notes) {
      println(`  ${orange("•")} ${wrapText(note, 76)}`);
    }
  }

  println();
  return false;
}

// ---- /compare ----

async function cmdSearch(args, { client, context }) {
  const query = (args || "").trim();
  if (!query) {
    printWarning("Usage: /search <query>  (e.g. /search nano banana)");
    return false;
  }

  const spinner = startSpinner(`Searching for "${query}"...`);

  // Run both queries in parallel
  const [toolsResult, modelsResult] = await Promise.all([
    callTool(client, "list_tools", { limit: 50 }),
    callTool(client, "list_models", { limit: 50 }),
  ]);
  stopSpinner(spinner);

  const q = query.toLowerCase();
  const toolMatches = (toolsResult?.data?.tools ?? []).filter((t) => {
    const haystack =
      `${t.name} ${t.slug} ${(t.categories || []).join(" ")}`.toLowerCase();
    return haystack.includes(q);
  });
  const modelMatches = (modelsResult?.data?.models ?? []).filter((m) => {
    const haystack = `${m.name} ${m.provider ?? ""} ${m.slug}`.toLowerCase();
    return haystack.includes(q);
  });

  println();
  println(section(`Search: "${query}"`));
  println();

  if (toolMatches.length === 0 && modelMatches.length === 0) {
    printWarning(
      `No tools or models matching "${query}" in the first 50 of each.`,
    );
    println(
      dim(`  Try ` / models < search > ``) +
        dim(` or `) +
        orange(`/tools <search>`) +
        dim(` for category-specific search.`),
    );
    println();
    return false;
  }

  if (toolMatches.length > 0) {
    println(bold(`Tools (${toolMatches.length})`));
    println();
    const rows = toolMatches.map((t, i) => ({
      n: i + 1,
      name: t.name,
      categories: (t.categories || []).join(", "),
      access: (t.accessTypes || []).join(", ") || "—",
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
          { key: "categories", header: "Categories" },
          { key: "access", header: "Access" },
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
  }

  if (modelMatches.length > 0) {
    println(bold(`Models (${modelMatches.length})`));
    println();
    const rows = modelMatches.map((m, i) => ({
      n: i + 1,
      name: m.name,
      type: m.type,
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
          { key: "type", header: "Type" },
          { key: "provider", header: "Provider" },
          { key: "tools", header: "Tools", align: "right" },
        ],
        rows,
      ),
    );
    println();
  }

  // Store the combined match so the user can type a number
  const allMatches = [
    ...toolMatches.map((t) => ({ kind: "tool", item: t })),
    ...modelMatches.map((m) => ({ kind: "model", item: m })),
  ];
  context.lastList = { type: "search", items: allMatches };
  context.lastResult = {
    type: "search",
    data: { tools: toolMatches, models: modelMatches, query },
  };
  return false;
}

async function cmdCompare({ client, _context }) {
  const modelId = await promptInput(
    "Model slug to compare (or number from /models)",
  );
  if (!modelId) {
    printWarning("Cancelled.");
    return false;
  }

  const tools = [];
  for (let i = 0; i < 3; i++) {
    const label = i === 0 ? "Tool 1" : `Tool ${i + 1} (Enter to skip)`;
    const t = await promptInput(label);
    if (!t) break;
    tools.push(t);
  }
  if (tools.length < 2) {
    printError("Need at least 2 tools to compare.");
    return false;
  }

  const qtyStr = await promptInput("Quantity per month");
  if (!qtyStr) {
    printWarning("Cancelled.");
    return false;
  }
  const quantity = parseInt(qtyStr, 10);
  if (!Number.isFinite(quantity) || quantity < 1) {
    printError("Quantity must be a positive integer.");
    return false;
  }

  const accessType = (
    await promptInput("Access type? (api/ui/node)", "api")
  )?.toLowerCase();
  if (!["api", "ui", "node"].includes(accessType)) {
    printError("Access type must be api, ui, or node.");
    return false;
  }

  const resolution = await promptInput("Resolution? (Enter to skip)");

  return await runCompare({
    client,
    modelId,
    toolSlugs: tools,
    quantity,
    accessType,
    resolution: resolution || undefined,
  });
}

async function runCompare({
  client,
  modelId,
  toolSlugs,
  quantity,
  accessType,
  resolution,
}) {
  const params = { modelId, toolSlugs, quantity, accessType };
  if (resolution) params.resolutionTier = resolution;

  const spinner = startSpinner(
    `Comparing ${toolSlugs.join(", ")} for ${modelId}...`,
  );

  let result;
  try {
    result = await callTool(client, "compare_tools", params, 30000);
  } finally {
    stopSpinner(spinner);
  }

  if (!result?.data) {
    println();
    if (result?.error) {
      printError(result.error);
    } else {
      printError("No comparison data returned.");
    }
    println();
    return false;
  }

  println();
  println(section(`Comparison: ${quantity} × ${modelId} via ${accessType}`));
  println();

  return await showCalculateResults(result, {
    modelId,
    quantity,
    accessType,
    resolution,
  });
}

// ---- /usage ----

async function cmdUsage({ client }) {
  const result = await callTool(client, "get_usage", {});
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
    return false;
  }
  if (result?._mcpError) {
    println();
    printError("Could not fetch usage data.");
    println(dim(result._mcpError));
    println();
    return false;
  }
  if (!result) {
    printError("Could not fetch usage data.");
    return false;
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
  return false;
}

// ---- /boards ----

async function cmdBoards({ client }) {
  const result = await callTool(client, "list_boards", {});
  const boards = result?.data?.results;
  if (!boards?.length) { println(); printWarning("No boards found."); return false; }
  println(); println(section("Your Boards")); println();
  for (const b of boards) {
    println(`  ${orange("•")} ${b.name}  ${dim(`(${b.itemCount ?? 0} items)`)}`);
    if (b.lastUsedAt) println(`    Last used: ${b.lastUsedAt.slice(0, 10)}`);
  }
  println(); println(dim("/board <name> to view items.")); println(); return false;
}

// ---- /board ----

async function cmdBoard(args, { client }) {
  const name = args.join(" ").trim();
  if (!name) { printError("Usage: /board <name>"); return false; }
  const result = await callTool(client, "get_board", { board: name });
  const d = result?.data;
  if (d?.error === "ambiguous_name") { printWarning("Multiple boards match. Pick one:"); for (const c of d.candidates || []) println(`  ${cyan(c.id)}  ${dim(c.name)}`); return false; }
  if (d?.error === "board_not_found") { printWarning("Board not found."); return false; }
  if (!d?.board) { printWarning("No data returned."); return false; }
  println(); println(section(d.board.name)); println();
  for (const item of d.items || []) {
    const label = item.itemType === "prompt" ? "Prompt" : item.itemType === "image" ? "Image" : "Workflow";
    println(`  ${orange("•")} [${label}] ${item.title || item.promptText?.slice(0, 60) || item.itemId}`);
  }
  println(); return false;
}

// ---- /images ----

async function cmdImages(args, { client }) {
  const query = args.join(" ").trim();
  const result = await callTool(client, "search_images", { query: query || undefined });
  const images = result?.data?.results;
  if (!images?.length) { println(); printWarning("No images found."); return false; }
  println(); println(section(`Images (${images.length})`)); println();
  for (const img of images) { println(`  ${orange("•")} ${img.description || img.id}`); if (img.tags?.length) println(`    ${img.tags.join(", ")}`); }
  println(); return false;
}

// ---- /prompts ----

async function cmdPrompts(args, { client }) {
  const query = args.join(" ").trim();
  const result = await callTool(client, "search_prompts", { query: query || undefined });
  const prompts = result?.data?.results;
  if (!prompts?.length) { println(); printWarning("No prompts found."); return false; }
  println(); println(section(`Prompts (${prompts.length})`)); println();
  for (const p of prompts) { println(`  ${orange("•")} ${p.title || "Untitled"}`); println(`    ${dim(p.promptText?.slice(0, 100))}`); }
  println(); return false;
}

// ---- /history ----

async function cmdHistory(_args, { client }) {
  const result = await callTool(client, "get_generation_history", {});
  const jobs = result?.data?.results;
  if (!jobs?.length) { println(); printWarning("No generation history."); return false; }
  println(); println(section(`History (${jobs.length})`)); println();
  for (const j of jobs) { println(`  ${orange("•")} ${j.modelSlug}  ${dim(j.completedAt?.slice(0, 10) || "")}`); if (j.costUsd) println(`    ${money(j.costUsd)}`); }
  println(); return false;
}

// ---- /status ----

async function cmdStatus() {
  const { getApiKey, maskKey, credentialsAreReadable, credentialsPath } =
    await import("./credentials.mjs");
  const { existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { homedir } = await import("node:os");

  const key = getApiKey();
  const fromEnv = !!process.env.SCOPEFUL_API_KEY;

  println();
  println(section("Status"));
  println();
  println(
    keyValue([
      ["Logged in", key ? green("yes") : red("no")],
      ["Key", key ? maskKey(key) : "—"],
      ["Source", fromEnv ? "SCOPEFUL_API_KEY env var" : credentialsPath()],
      ["Credentials file", credentialsAreReadable() ? "present" : "missing"],
    ]),
  );

  const skillDirs = [
    [join(homedir(), ".agents", "skills", "scopeful-cli"), "Agent skills"],
    [join(homedir(), ".claude", "skills", "scopeful-cli"), "Claude Code"],
    [join(homedir(), ".cursor", "skills", "scopeful-cli"), "Cursor"],
  ];
  const installed = skillDirs.filter(([d]) => existsSync(d));
  println(
    keyValue([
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
  return false;
}

// ---- MCP helper ----

async function callTool(client, name, args, timeout = 15000) {
  try {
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

    return JSON.parse(raw);
  } catch (e) {
    const msg = e?.message ?? String(e);
    if (msg.includes("not found") || msg.includes("unknown tool")) {
      return { _toolNotFound: true, _tool: name };
    }
    if (e instanceof SyntaxError) {
      return { _mcpError: msg };
    }
    throw e;
  }
}

// ---- Prompt helpers ----

async function promptChoice(question, options) {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    println();
    println(bold(question));
    println();
    for (let i = 0; i < options.length; i++) {
      const num = orange(String(i + 1).padStart(2, " "));
      println(`  ${num}  ${options[i].label} ${dim(`(${options[i].value})`)}`);
    }
    println();
    while (true) {
      const answer = (await rl.question(buildPrompt())).trim();
      if (!answer) {
        println(dim("Cancelled."));
        return null;
      }
      const n = parseInt(answer, 10);
      if (n >= 1 && n <= options.length) {
        return options[n - 1].value;
      }
      // Also accept the value directly
      const match = options.find((o) => o.value === answer.toLowerCase());
      if (match) return match.value;
      printError(`Choose 1–${options.length} or type the value.`);
    }
  } finally {
    rl.close();
  }
}

async function promptInput(question, defaultValue = "") {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const suffix = defaultValue ? dim(` [${defaultValue}]`) : "";
    const answer = (await rl.question(`${bold(question)}${suffix}: `)).trim();
    return answer || defaultValue;
  } finally {
    rl.close();
  }
}

// ---- Spinner ----

function startSpinner(message) {
  if (!process.stdout.isTTY) {
    println(dim(`${message}...`));
    return null;
  }
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0;
  process.stdout.write(`  ${dim(frames[0])} ${dim(message)}`);
  const timer = setInterval(() => {
    i = (i + 1) % frames.length;
    process.stdout.write(`\r  ${dim(frames[i])} ${dim(message)}`);
  }, 80);
  return timer;
}

function stopSpinner(timer) {
  if (!timer) return;
  clearInterval(timer);
  process.stdout.write("\r\x1b[2K");
}

// ---- Text wrapping ----

function wrapText(text, width) {
  if (!text) return "";
  const words = String(text).split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > width) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines.join("\n");
}
