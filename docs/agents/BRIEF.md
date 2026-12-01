# BRIEF template

Use this to dispatch work to an agent (T3, Claude Code, Codex, Cline). Fill every field, in this order. ROLE may sit on the BRIEF FOR line. Keep it short; link to AGENTS.md instead of repeating it.

```text
BRIEF FOR: <agent and model, effort>. ROLE: <builder | reviewer | ...>, <one line on scope>
GOAL: <the outcome in one or two sentences, plus a numbered list if there are several items>
CONTEXT: <branch and base (new branch from origin/main), relevant files, prior decisions, who approved what and when>
HARD RULES: <non-negotiables: ASCII only, Conventional Commits, one branch, open a PR and never merge, work only in this worktree, the "Never" list in AGENTS.md>
DONE WHEN: <checkable conditions: pnpm verify passes, PR open against main, specific behaviour visible>
DO NOT: <out-of-scope work and forbidden actions: touch .env files, call HappyScribe or create an order from tests or CI, push to main, merge>
RETURN: <what to report back: PR link, summary, test results, anything skipped and why>
```

## Example

```text
BRIEF FOR: Claude (Opus, medium). ROLE: Builder for a single bug-fix PR.
GOAL: Stop polling a HappyScribe order once it reports failed, and show the upstream message.
CONTEXT: New branch fix-failed-order-polling from origin/main. Polling lives in src/lib/processing/api.ts.
HARD RULES: ASCII only. Conventional Commits. Open a PR against main and never merge.
DONE WHEN: A unit test covers the failed state; pnpm verify passes; the PR is open.
DO NOT: Call HappyScribe from tests. Touch .env files. Change the UI layout.
RETURN: PR link, summary, verify output, anything skipped and why.
```
