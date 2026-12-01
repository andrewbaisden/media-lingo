import { describe, expect, it } from "vitest";

import {
  checkCommand,
  checkToolCall,
  containsRemoteDatabaseUrl,
  isProtectedEnvPath,
} from "./guard.mjs";

describe("env files", () => {
  it.each([
    ".env",
    ".env.local",
    ".env.production",
    "/repo/.env.development.local",
  ])("protects %s", (file) => {
    expect(isProtectedEnvPath(file)).toBe(true);
    expect(checkToolCall("Read", { file_path: file })).toMatch(/Blocked/);
    expect(checkToolCall("Write", { file_path: file, content: "x" })).toMatch(
      /Blocked/,
    );
    expect(checkToolCall("read_file", { path: file })).toMatch(/Blocked/);
  });

  it.each([".env.example", "src/lib/env.ts", ".envrc.md", "environment.ts"])(
    "allows %s",
    (file) => {
      expect(isProtectedEnvPath(file)).toBe(false);
      expect(checkToolCall("Read", { file_path: file })).toBeNull();
    },
  );

  it.each([
    "cat .env.local",
    "cp .env.example .env.local",
    "echo KEY=1 >> .env",
    "source ./.env.production",
    "ls .env*",
  ])("blocks shell access: %s", (command) => {
    expect(checkCommand(command)).toMatch(/\.env/);
  });

  it.each([
    "cat .env.example",
    "node -e 'console.log(process.env.HOME)'",
    "pnpm test",
  ])("allows shell command: %s", (command) => {
    expect(checkCommand(command)).toBeNull();
  });

  it("blocks env files in a Codex apply_patch", () => {
    const patch =
      "*** Begin Patch\n*** Update File: .env.local\n@@\n-A\n+B\n*** End Patch";
    expect(checkToolCall("apply_patch", { input: patch })).toMatch(/Blocked/);
  });

  it("blocks env globs", () => {
    expect(checkToolCall("Grep", { pattern: "KEY", glob: ".env*" })).toMatch(
      /Blocked/,
    );
  });
});

describe("git push", () => {
  it.each([
    "git push --force",
    "git push -f origin main",
    "git push --force-with-lease",
    "git push origin +main",
    "git -C repo push --force-if-includes",
    "pnpm test && git push -fu origin feature",
  ])("blocks %s", (command) => {
    expect(checkCommand(command)).toMatch(/force-push/);
  });

  it.each([
    "git push",
    "git push -u origin harness-agent-setup",
    "git commit -m 'fix: force it'",
  ])("allows %s", (command) => {
    expect(checkCommand(command)).toBeNull();
  });
});

describe("git hooks", () => {
  it.each([
    "git push --no-verify",
    "git push --no-verify origin HEAD:main",
    "git -c core.hooksPath=/dev/null push",
    "git config core.hooksPath /tmp/none",
    "git config --unset core.hooksPath",
  ])("blocks %s", (command) => {
    expect(checkCommand(command)).toMatch(/skip git hooks/);
  });

  it.each([
    "git config core.hooksPath .githooks",
    "git config --get core.hooksPath",
    "git commit --no-verify -m wip",
  ])("allows %s", (command) => {
    expect(checkCommand(command)).toBeNull();
  });
});

describe("rm", () => {
  it.each([
    "rm -rf node_modules",
    "rm -fr .next",
    "rm -r -f dist",
    "rm --recursive --force x",
    "sudo rm -Rf /",
  ])("blocks %s", (command) => {
    expect(checkCommand(command)).toMatch(/rm -rf/);
  });

  it.each([
    'bash -c "rm -rf build"',
    "sh -lc 'cd x && rm -rf y'",
    'echo "$(rm -rf tmp)"',
    "find . -name x | xargs rm -rf",
  ])("blocks nested %s", (command) => {
    expect(checkCommand(command)).toMatch(/rm -rf/);
  });

  it("allows rm -rf and force-push mentioned inside a quoted message", () => {
    const command =
      'git commit -m "chore: deny force-push and rm -rf" -m "line one\nrm -rf in text; git push --force"';
    expect(checkCommand(command)).toBeNull();
  });

  it.each(["rm file.txt", "rm -r empty-dir", "rm -f stale.log"])(
    "allows %s",
    (command) => {
      expect(checkCommand(command)).toBeNull();
    },
  );
});

describe("database URLs", () => {
  it("blocks remote database URLs", () => {
    expect(
      containsRemoteDatabaseUrl(
        "postgres://admin:pw@prod-db.example.com:5432/app",
      ),
    ).toBe(true);
    expect(checkCommand("psql postgresql://u:p@db.internal/app")).toMatch(
      /database/,
    );
    expect(
      checkToolCall("Write", {
        file_path: "x.ts",
        content: 'const u = "mongodb+srv://u:p@cluster0.mongodb.net"',
      }),
    ).toMatch(/database/);
  });

  it("allows local database URLs and ordinary URLs", () => {
    expect(
      containsRemoteDatabaseUrl("postgres://u:p@localhost:5432/test"),
    ).toBe(false);
    expect(containsRemoteDatabaseUrl("redis://127.0.0.1:6379")).toBe(false);
    expect(
      containsRemoteDatabaseUrl("https://www.happyscribe.com/api/v1"),
    ).toBe(false);
  });
});
