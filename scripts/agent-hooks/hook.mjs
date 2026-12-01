#!/usr/bin/env node
// Agent hook entry point shared by Claude Code, Codex and Cline.
//
//   node scripts/agent-hooks/hook.mjs <pre|post|stop> [--agent=claude|codex|cline]
//
// pre:  deny dangerous tool calls (.env files, force-push, rm -rf, remote DB URLs).
// post: run Prettier and ESLint --fix on the files the tool just edited.
// stop: run `pnpm verify` and feed failures back to the agent.
//
// Claude Code and Codex: exit 2 + stderr denies or reports; Stop prints
// {"decision":"block","reason":...}. Cline: prints {"cancel", "contextModification", "errorMessage"}.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkToolCall, isProtectedEnvPath, patchPaths } from "./guard.mjs";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const BIN = path.join(ROOT, "node_modules", ".bin");
const STAMP = path.join(
  ROOT,
  "node_modules",
  ".cache",
  "medialingo-agent-verify.json",
);
const FORMAT_EXT = /\.(?:[cm]?[jt]sx?|json|css|md|ya?ml|html)$/i;
const LINT_EXT = /\.(?:[cm]?[jt]sx?)$/i;

const event = process.argv[2];
const agent = (
  process.argv.find((a) => a.startsWith("--agent=")) ?? "--agent=claude"
).slice(8);

function readStdin() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Normalise the different agent payloads to { toolName, input }. */
function toolCall(payload) {
  if (agent === "cline") {
    const body = payload.preToolUse ?? payload.postToolUse ?? {};
    return {
      toolName: body.toolName ?? body.tool,
      input: body.parameters ?? {},
    };
  }
  return { toolName: payload.tool_name, input: payload.tool_input ?? {} };
}

function clineReply({ cancel = false, context = "", error = "" } = {}) {
  process.stdout.write(
    JSON.stringify({
      cancel,
      contextModification: context,
      errorMessage: error,
    }) + "\n",
  );
  process.exit(0);
}

function deny(message) {
  if (agent === "cline") clineReply({ cancel: true, error: message });
  process.stderr.write(message + "\n");
  process.exit(2);
}

function feedback(message) {
  if (agent === "cline") clineReply({ context: message });
  process.stderr.write(message + "\n");
  process.exit(2);
}

function ok() {
  if (agent === "cline") clineReply();
  process.exit(0);
}

function editedFiles(input) {
  const candidates = [
    input.file_path,
    input.path,
    input.notebook_path,
    ...patchPaths(input.patch ?? input.input ?? input.command),
  ].filter((p) => typeof p === "string" && p.length > 0);
  return [...new Set(candidates)]
    .map((p) => path.resolve(ROOT, p))
    .filter(
      (p) =>
        p.startsWith(ROOT + path.sep) &&
        !p.includes(`${path.sep}node_modules${path.sep}`) &&
        !p.includes(`${path.sep}.next${path.sep}`) &&
        !isProtectedEnvPath(p) &&
        FORMAT_EXT.test(p) &&
        existsSync(p),
    );
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

function tail(text, lines = 80) {
  return text.trim().split("\n").slice(-lines).join("\n");
}

function onPre(payload) {
  const { toolName, input } = toolCall(payload);
  const reason = checkToolCall(toolName, input);
  if (reason) deny(reason);
  ok();
}

function onPost(payload) {
  const { input } = toolCall(payload);
  const files = editedFiles(input);
  if (files.length === 0) ok();

  run(path.join(BIN, "prettier"), [
    "--write",
    "--ignore-unknown",
    "--log-level=warn",
    ...files,
  ]);
  const lintable = files.filter((f) => LINT_EXT.test(f));
  if (lintable.length > 0) {
    const lint = run(path.join(BIN, "eslint"), [
      "--fix",
      "--no-warn-ignored",
      ...lintable,
    ]);
    if (lint.status !== 0) {
      feedback(
        `ESLint found problems in the file you just edited:\n${tail(lint.output, 40)}`,
      );
    }
  }
  ok();
}

/** Hash of the whole working tree (tracked + untracked, minus ignored files). */
function treeState() {
  const index = path.join(tmpdir(), `medialingo-verify-${process.pid}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    spawnSync("git", ["read-tree", "HEAD"], { cwd: ROOT, env });
    spawnSync("git", ["add", "-A"], { cwd: ROOT, env });
    const tree = spawnSync("git", ["write-tree"], {
      cwd: ROOT,
      env,
      encoding: "utf8",
    });
    return createHash("sha1")
      .update(tree.stdout ?? "")
      .digest("hex");
  } finally {
    rmSync(index, { force: true });
  }
}

function readStamp() {
  try {
    return JSON.parse(readFileSync(STAMP, "utf8"));
  } catch {
    return {};
  }
}

function writeStamp(stamp) {
  mkdirSync(path.dirname(STAMP), { recursive: true });
  writeFileSync(STAMP, JSON.stringify(stamp));
}

function onStop(payload) {
  const state = treeState();
  const stamp = readStamp();

  // Nothing changed since the last passing run: no need to rebuild.
  if (stamp.state === state && stamp.passed) ok();

  // Already blocked once for this exact tree and the agent changed nothing: let it stop
  // rather than loop forever. The failure was already reported.
  const active = payload.stop_hook_active === true;
  if (active && stamp.state === state && stamp.passed === false) ok();

  const result = run("pnpm", ["verify"]);
  const passed = result.status === 0;
  writeStamp({ state, passed, at: new Date().toISOString() });
  if (passed) ok();

  const reason = `pnpm verify failed. You are not done until it passes. Fix the failures below, then finish.\n\n${tail(result.output)}`;
  if (agent === "cline") clineReply({ context: reason });
  process.stdout.write(JSON.stringify({ decision: "block", reason }) + "\n");
  process.exit(0);
}

const payload = readStdin();
if (event === "pre") onPre(payload);
else if (event === "post") onPost(payload);
else if (event === "stop") onStop(payload);
else {
  process.stderr.write(`Unknown hook event: ${event}\n`);
  process.exit(1);
}
