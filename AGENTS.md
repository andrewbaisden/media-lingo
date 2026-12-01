<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# MediaLingo

MediaLingo transcribes an audio or video file, translates the transcript, and speaks the translation. HappyScribe handles transcription and translation. Voicebox handles speech. Next.js App Router, pnpm, Vitest, Playwright.

## Never

- Add auth, a database, billing, or dubbing.
- Send `HAPPYSCRIBE_API_KEY` or signed upload URLs to the browser, or log them. Keys stay in server code.
- Read or write `.env`, `.env.local` or `.env.*`. Only `.env.example` is for agents.
- Let `pnpm test` or CI call HappyScribe or create an order. `pnpm test:integration` is opt-in and never creates an order.
- Merge a PR, push to `main`, force-push, or `rm -rf`.

## Workflow

- Agents work on a branch, open a PR against `main`, and never merge. Humans merge and deploy.
- You are not done until `pnpm verify` passes (lint, typecheck, test, build).
- Dispatch work with the BRIEF template: [docs/agents/BRIEF.md](docs/agents/BRIEF.md).
- A local pre-push hook (`.githooks/pre-push`) refuses any push to `refs/heads/main` and tells you to open a PR. `pnpm install` enables it via the `prepare` script (`git config core.hooksPath .githooks`); run `pnpm prepare` if `git config core.hooksPath` is empty. It does not run verify.
- Deliberate bypass, for Andrew only: `git push --no-verify`. Agents must never use `--no-verify` and must never change `core.hooksPath`.
- When an agent makes the same mistake twice, log it in [docs/agent-mistakes.md](docs/agent-mistakes.md) and turn it into a rule, then a lint or test.

## Setup

```bash
pnpm install
cp .env.example .env.local   # a human fills in HAPPYSCRIBE_API_KEY
pnpm dev                     # http://127.0.0.1:3000
pnpm agent:boot              # dev server on this worktree's own port
```

`pnpm agent:boot` picks a port from the worktree path (3100-3899, next free one if busy) so parallel worktrees do not collide. `pnpm agent:boot --print` prints the port. Run e2e against it with `PORT=<port> pnpm test:e2e`.

When `HAPPYSCRIBE_ORGANIZATION_ID` is empty, use the first workspace from `GET /organizations`.

Voicebox is part of the stack: the Apple Silicon build from https://voicebox.sh/download/mac-arm, open, with a voice profile. Do not install Voicebox, Docker, or model downloads unless the user asks.

## Commands

```bash
pnpm verify             # lint && typecheck && test && build (CI runs this)
pnpm lint               # eslint + prettier --check
pnpm format             # prettier --write
pnpm typecheck
pnpm test               # vitest, no network
pnpm test:e2e           # playwright, all API routes mocked
pnpm test:integration   # opt-in, real key, lists workspaces, no order
```

CI: `.github/workflows/ci.yml` runs `pnpm verify` and `pnpm test:e2e` on pull requests and pushes to `main`.

## Agent hooks

Claude Code (`.claude/settings.json`), Codex (`.codex/hooks.json`) and Cline (`.clinerules/hooks/`) share `scripts/agent-hooks/hook.mjs`:

- PreToolUse denies `.env*` access (except `.env.example`), force-push, `git push --no-verify` or changing `core.hooksPath`, `rm -rf`, and non-local database URLs.
- PostToolUse runs Prettier and `eslint --fix` on the edited file.
- Stop (Cline: TaskComplete) runs `pnpm verify` when the tree changed since the last pass and feeds failures back.

## HappyScribe

Base URL `https://www.happyscribe.com/api/v1`, header `Authorization: Bearer`. Use the current orders API:

- `GET /uploads/new?filename=` returns `{ signedUrl }`. The browser PUTs the file there. The same URL is the order `url`. No S3 bucket.
- `GET /organizations` supplies `organization_id` unless `HAPPYSCRIBE_ORGANIZATION_ID` is set.
- `POST /orders` with `service: "auto"` and `confirm: true` creates a transcription. Not deprecated `POST /transcriptions`.
- `POST /orders/translation` with `target_languages: ["es"]` creates a translation. Not deprecated `POST /task/transcription_translation`.
- Poll `GET /orders/:id`. Finished is `fulfilled`. `outputsIds[0]` is the transcript id, not the numeric `transcriptions[].id`.
- Transcript text is not on the order: `POST /exports` with `format: "txt"`, poll `GET /exports/:id` until `ready`, download `download_link` on the server.
- File orders need a BCP-47 source language (`en-US`); `auto` is for meetings. Translation codes are short (`es`, `pt-BR`, `pt-PT`).
- Do not pass raw upstream bodies to the browser.

## Voicebox

Default `http://127.0.0.1:17493` via `VOICEBOX_API_URL`.

- `GET /health`, `GET /profiles`. Hide profiles with `voice_type: "import"`. There is no anonymous voice.
- `POST /generate` with `profile_id` (and the profile `engine` when given; presets such as Alloy use `kokoro`), then `GET /generate/:id/status` until `completed`.
- Proxy `GET /audio/:id`. Never send `audio_path` to the browser.
- Transcription and translation still finish when Voicebox is down. Speech does not.

## Git

- Conventional Commits: `type(scope): summary`, imperative, lowercase type, 72 chars max, ASCII only.
- Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `build`, `ci`.
- Scopes: `upload`, `transcription`, `translation`, `speech`, `ui`, `web`, `e2e`, `tools`, `repo`.
- Examples: `feat(speech): retry a failed Voicebox generation`, `fix(transcription): stop polling after a failed order`, `test(e2e): cover the translation failure path`, `chore(tools): add agent hooks`.
- Put details and behaviour changes in the body.
- One coherent change per branch: `feat-voice-retry`, `fix-export-polling`, `harness-agent-setup`.
- Never commit secrets, `.env` files, `node_modules`, `.next` or generated reports.
