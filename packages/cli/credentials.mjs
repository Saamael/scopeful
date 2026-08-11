/**
 * Credential management for the Scopeful CLI.
 *
 * API key resolution order:
 *   1. process.env.SCOPEFUL_API_KEY  (highest, lets users override)
 *   2. ~/.scopeful/credentials.json  (written by `scopeful login`)
 *
 * Storage: JSON file in user home, mode 0600 on POSIX. Windows ignores
 * the mode flag and uses inherited ACLs. Plaintext is the standard CLI
 * credential pattern (cf. ~/.npmrc, ~/.aws/credentials). If you ever
 * need OS keychain integration, that's a follow-up.
 *
 * Validation: hits /api/mcp and calls listTools. If the server returns
 * tools, the key is valid. Validation is best-effort: a transient
 * network blip returns false, but the next `scopeful <command>` will
 * retry.
 */

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
  existsSync,
  statSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

const REMOTE_URL =
  process.env.SCOPEFUL_MCP_URL ?? "https://app.scopeful.org/api/mcp";

const CREDENTIALS_VERSION = 1;

export function credentialsPath() {
  return join(homedir(), ".scopeful", "credentials.json");
}

export function getApiKey() {
  if (process.env.SCOPEFUL_API_KEY) return process.env.SCOPEFUL_API_KEY;
  const path = credentialsPath();
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf-8"));
    return typeof data.apiKey === "string" && data.apiKey.length > 0
      ? data.apiKey
      : null;
  } catch {
    return null;
  }
}

export function saveApiKey(apiKey) {
  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new Error("saveApiKey: apiKey must be a non-empty string");
  }
  const path = credentialsPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      {
        version: CREDENTIALS_VERSION,
        apiKey,
        savedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
}

export function clearApiKey() {
  const path = credentialsPath();
  if (existsSync(path)) unlinkSync(path);
}

export function credentialsAreReadable() {
  const path = credentialsPath();
  if (!existsSync(path)) return false;
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export function maskKey(key) {
  if (!key || typeof key !== "string" || key.length < 12) return "***";
  return key.slice(0, 7) + "..." + key.slice(-4);
}

export async function validateApiKey(apiKey) {
  if (!apiKey || typeof apiKey !== "string") return false;
  try {
    const { StreamableHTTPClientTransport } =
      await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const { Client } =
      await import("@modelcontextprotocol/sdk/client/index.js");
    const transport = new StreamableHTTPClientTransport(new URL(REMOTE_URL), {
      requestInit: {
        headers: { Authorization: `Bearer ${apiKey}` },
      },
    });
    const client = new Client(
      { name: "scopeful-cli-validate", version: "1.2.0" },
      { capabilities: {} },
    );
    await client.connect(transport);
    const { tools } = await client.listTools();
    await client.close();
    return Array.isArray(tools) && tools.length > 0;
  } catch {
    return false;
  }
}
