#!/usr/bin/env node
// Start `next dev` on a port that belongs to this worktree, so parallel
// worktrees do not fight over port 3000.
//
//   pnpm agent:boot           start the dev server on this worktree's port
//   pnpm agent:boot --print   print the port and exit
//
// The port is derived from the worktree path (range 3100-3899). If that port is
// busy, the next free port is used. PORT in the environment wins if set.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "127.0.0.1";
const BASE = 3100;
const RANGE = 800;

export function preferredPort(root = ROOT) {
  const hash = createHash("sha1").update(root).digest();
  return BASE + (hash.readUInt32BE(0) % RANGE);
}

function isFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, HOST);
  });
}

async function choosePort() {
  if (process.env.PORT) return Number(process.env.PORT);
  const start = preferredPort();
  for (let offset = 0; offset < RANGE; offset += 1) {
    const port = BASE + ((start - BASE + offset) % RANGE);
    if (await isFree(port)) return port;
  }
  throw new Error("No free port found in 3100-3899.");
}

const port = await choosePort();

if (process.argv.includes("--print")) {
  process.stdout.write(`${port}\n`);
  process.exit(0);
}

process.stdout.write(
  `MediaLingo dev server for ${ROOT}\n` +
    `  http://${HOST}:${port}\n` +
    `  e2e against it: PORT=${port} pnpm test:e2e\n\n`,
);

const child = spawn(
  "pnpm",
  ["exec", "next", "dev", "--hostname", HOST, "--port", String(port)],
  {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, PORT: String(port) },
  },
);
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
