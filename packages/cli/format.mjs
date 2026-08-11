/**
 * Output formatting for the Scopeful CLI.
 *
 * No external dependencies — ANSI escape codes only. Colors auto-disable
 * when stdout is not a TTY (piped to a file, another command, etc.) or
 * when NO_COLOR is set in the environment.
 *
 * Exports:
 *   c       — raw ANSI code constants
 *   color   — wrap a string in ANSI codes
 *   bold, dim, orange, red, green, yellow, gray, cyan
 *   error   — bold red (for error messages)
 *   success — green (for success messages)
 *   money   — format a number as USD ($2.50, $0.0055, —)
 *   table   — render aligned columns from row objects
 *   section — boxed section header
 *   prompt  — dim text for user prompts
 *   json    — pretty-printed JSON (for --json mode)
 */

const isTTY = Boolean(process.stdout.isTTY);
const useColor = isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";

const codes = useColor
  ? {
      reset: "\x1b[0m",
      bold: "\x1b[1m",
      dim: "\x1b[2m",
      italic: "\x1b[3m",
      underline: "\x1b[4m",
      // Foreground
      black: "\x1b[30m",
      red: "\x1b[31m",
      green: "\x1b[32m",
      yellow: "\x1b[33m",
      blue: "\x1b[34m",
      magenta: "\x1b[35m",
      cyan: "\x1b[36m",
      white: "\x1b[37m",
      gray: "\x1b[90m",
      // Bright foreground
      brightRed: "\x1b[91m",
      brightGreen: "\x1b[92m",
      brightYellow: "\x1b[93m",
      brightBlue: "\x1b[94m",
      brightCyan: "\x1b[96m",
      brightWhite: "\x1b[97m",
      // 256-color — Scopeful safety orange
      orange: "\x1b[38;5;208m",
      // Background
      bgOrange: "\x1b[48;5;208m",
    }
  : Object.fromEntries(
      Object.keys({
        reset: 1,
        bold: 1,
        dim: 1,
        italic: 1,
        underline: 1,
        black: 1,
        red: 1,
        green: 1,
        yellow: 1,
        blue: 1,
        magenta: 1,
        cyan: 1,
        white: 1,
        gray: 1,
        brightRed: 1,
        brightGreen: 1,
        brightYellow: 1,
        brightBlue: 1,
        brightCyan: 1,
        brightWhite: 1,
        orange: 1,
        bgOrange: 1,
      }).map((k) => [k, ""]),
    );

export const c = codes;

function wrap(code, str) {
  if (!code) return String(str);
  return `${code}${str}${codes.reset}`;
}

export const color = wrap;
export const bold = (s) => wrap(codes.bold, s);
export const dim = (s) => wrap(codes.dim, s);
export const italic = (s) => wrap(codes.italic, s);
export const underline = (s) => wrap(codes.underline, s);
export const orange = (s) => wrap(codes.orange, s);
export const red = (s) => wrap(codes.red, s);
export const green = (s) => wrap(codes.green, s);
export const yellow = (s) => wrap(codes.yellow, s);
export const gray = (s) => wrap(codes.gray, s);
export const cyan = (s) => wrap(codes.cyan, s);
export const error = (s) => wrap(codes.bold + codes.red, s);
export const success = (s) => wrap(codes.green, s);
export const warning = (s) => wrap(codes.yellow, s);

const ANSI_RE = /\x1b\[[0-9;]*m/g;

function stripAnsi(str) {
  return String(str ?? "").replace(ANSI_RE, "");
}

function visibleLength(str) {
  return stripAnsi(str).length;
}

/**
 * Format a number as USD. Shows 2 decimals for amounts >= $0.01,
 * 4 decimals for sub-cent amounts, and "—" for null/undefined.
 */
export function money(amount) {
  if (amount == null || Number.isNaN(amount)) return gray("—");
  const n = Number(amount);
  if (n === 0) return "$0.00";
  if (Math.abs(n) < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

/**
 * Format a percentage with one decimal.
 */
export function percent(amount) {
  if (amount == null || Number.isNaN(amount)) return gray("—");
  return `${(Number(amount) * 100).toFixed(1)}%`;
}

/**
 * Pad a string to a target visible width, respecting ANSI codes.
 */
function padTo(str, width, align = "left") {
  const s = stripAnsi(str);
  const len = s.length;
  if (len >= width) return s;
  const padding = " ".repeat(width - len);
  return align === "right" ? padding + s : s + padding;
}

/**
 * Render a table from an array of row objects.
 *
 * @param {Array<{key: string, header: string, format?: (val, row, idx) => string, align?: 'left'|'right', minWidth?: number}>} columns
 * @param {Array<object>} rows
 * @returns {string} — the rendered table (no trailing newline)
 */
export function table(columns, rows) {
  if (!rows || rows.length === 0) return dim("(empty)");

  const widths = columns.map((col) => {
    const headerLen = visibleLength(col.header);
    const maxContent = rows.reduce((max, row, idx) => {
      const raw = row[col.key];
      const val = col.format ? col.format(raw, row, idx) : raw;
      return Math.max(max, visibleLength(val ?? ""));
    }, 0);
    return Math.max(headerLen, maxContent, col.minWidth || 0);
  });

  const lines = [];

  // Header row
  lines.push(
    columns
      .map((col, i) => padTo(bold(col.header), widths[i], col.align))
      .join("  "),
  );

  // Separator
  lines.push(columns.map((col, i) => dim("─".repeat(widths[i]))).join("  "));

  // Data rows
  rows.forEach((row, idx) => {
    lines.push(
      columns
        .map((col, i) => {
          const raw = row[col.key];
          const val = col.format ? col.format(raw, row, idx) : (raw ?? "");
          return padTo(String(val), widths[i], col.align);
        })
        .join("  "),
    );
  });

  return lines.join("\n");
}

/**
 * Render a boxed section header.
 */
export function section(title) {
  const bar = "─".repeat(Math.max(20, title.length + 4));
  return [bold(orange(title)), dim(bar)].join("\n");
}

/**
 * Render a numbered list of items.
 */
export function numberedList(items) {
  const maxIdx = items.length;
  const width = String(maxIdx).length;
  return items
    .map((item, i) => {
      const num = orange(String(i + 1).padStart(width, " "));
      return `  ${num}  ${item}`;
    })
    .join("\n");
}

/**
 * Render a key-value list, right-aligning the key.
 */
export function keyValue(pairs) {
  const maxKey = Math.max(...pairs.map((p) => visibleLength(p[0])));
  return pairs
    .map(([k, v]) => {
      const key = dim(k.padEnd(maxKey));
      return `  ${key}  ${v}`;
    })
    .join("\n");
}

/**
 * Pretty-print JSON for the --json flag output.
 */
export function json(obj) {
  return JSON.stringify(obj, null, 2);
}

/**
 * Print a line to stdout with a trailing newline.
 */
export function println(msg = "") {
  process.stdout.write(`${msg}\n`);
}

/**
 * Print an error message to stderr.
 */
export function printError(msg) {
  process.stderr.write(`${error(msg)}\n`);
}

/**
 * Print a success message.
 */
export function printSuccess(msg) {
  process.stdout.write(`${success(msg)}\n`);
}

/**
 * Print a warning message.
 */
export function printWarning(msg) {
  process.stdout.write(`${warning(msg)}\n`);
}
