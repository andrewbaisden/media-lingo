import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const hook = path.resolve(__dirname, "../.githooks/pre-push");
const sha = "1111111111111111111111111111111111111111";
const zero = "0000000000000000000000000000000000000000";

function prePush(...lines: string[]) {
  return spawnSync("sh", [hook, "origin", "git@github.com:x/y.git"], {
    input: lines.map((l) => `${l}\n`).join(""),
    encoding: "utf8",
  });
}

describe("pre-push main guard", () => {
  it("rejects a push to main", () => {
    const result = prePush(`refs/heads/main ${sha} refs/heads/main ${zero}`);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/refusing to push to main/);
    expect(result.stderr).toMatch(/pull request/);
  });

  it("rejects a feature branch pushed onto main", () => {
    const result = prePush(`refs/heads/feat-x ${sha} refs/heads/main ${sha}`);
    expect(result.status).toBe(1);
  });

  it("rejects when main is one of several refs", () => {
    const result = prePush(
      `refs/heads/feat-x ${sha} refs/heads/feat-x ${zero}`,
      `refs/heads/main ${sha} refs/heads/main ${sha}`,
    );
    expect(result.status).toBe(1);
  });

  it("allows a push to a feature branch", () => {
    const result = prePush(
      `refs/heads/harness-agent-setup ${sha} refs/heads/harness-agent-setup ${zero}`,
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("allows branches whose names only contain main", () => {
    const result = prePush(
      `refs/heads/main-fix ${sha} refs/heads/main-fix ${zero}`,
      `refs/heads/x ${sha} refs/heads/feature/main ${zero}`,
    );
    expect(result.status).toBe(0);
  });
});
