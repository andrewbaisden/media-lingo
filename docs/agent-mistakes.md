# Agent mistakes

A short log of mistakes agents made in this repo, so they turn into rules and then into checks.

## Process

1. When an agent makes a mistake that a human had to catch, add a row below.
2. When the same mistake happens a second time, add a rule to AGENTS.md and link the row.
3. Then make it impossible to repeat: a lint rule, a test, or a hook in `scripts/agent-hooks/`. Record which one.
4. Do not add ESLint or Prettier rules for a mistake that is not in this log at least twice.

## Log

| Date (YYYY-MM-DD) | Agent | Mistake                                    | Seen | Rule (AGENTS.md) | Check (lint, test or hook) |
| ----------------- | ----- | ------------------------------------------ | ---- | ---------------- | -------------------------- |
| _example_         | _any_ | _Called deprecated `POST /transcriptions`_ | 1    | -                | -                          |
