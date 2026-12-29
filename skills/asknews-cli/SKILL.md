---
name: asknews-cli
description: Use the AskNews CLI for current or historical news retrieval, story tracking, multi-source DeepNews research, web/Reddit/Wikipedia/X search, alerts, and any customer-facing AskNews API operation. Use when an agent needs sourced real-world information, news context, structured AskNews data, or safe AskNews automation.
---

# AskNews CLI

Use `asknews` instead of constructing HTTP requests. The CLI handles authentication, schema-derived
parameters, API errors, output formats, and mutation safeguards.

## Workflow

1. Verify availability with `asknews --version`. If it is missing, tell the user how to install it;
   do not invent an API fallback. If the version is older than 0.3.4, look for a newer copy without
   changing anything (`which -a asknews`, `~/.local/bin`, `bin` under `npm prefix -g`) and check it
   with `--version`. If it is 0.3.4 or later, use its full path for every command. If there is none,
   say so and ask whether to upgrade or continue with the old one. Ask before upgrading or removing
   anything.
2. Check credentials with `asknews auth status --offline --output json`. Never display credentials.
3. Select the narrowest command family that answers the request.
4. For unfamiliar or advanced options, run that command's `--help` before execution. The installed
   help is authoritative because it is generated from the current OpenAPI schema.
5. Start with a small result set, inspect structured output, then broaden only when needed.
6. Report the answer with dates and source provenance. Distinguish retrieved facts from your own
   synthesis. If step 1 found an older `asknews`, always say so in the answer, with its version and
   path, even when a newer copy worked.

## Select the command

| Need | Use |
| --- | --- |
| Current or historical articles, and anything about a company, person, brand or product | `asknews news search` |
| The most newsworthy world events, clustered into high-level narratives | `asknews stories list` (10 credits) to find the cluster, then `stories get <uuid>` for how it developed |
| A synthesized answer across multiple sources | `asknews research` |
| Live web, Reddit, Wikipedia, or X (Twitter) context | `asknews web`, `asknews reddit`, `asknews wiki`, `asknews x` |
| Existing monitoring configuration | `asknews alerts` |
| A less common public API capability | `asknews api list`, then a generated command |
| An API path with no generated command | `asknews request` as a last resort |

Use article search when the user needs evidence or a source set, and to research or track a
company, person, brand or product. Use stories only to understand the most newsworthy events:
they are high-level narratives, not a way to track one company or person. Use DeepNews only when
synthesis is requested or materially useful; it is slower and potentially more expensive than
retrieval.

## Output and context discipline

- Use `--output json` for agent inspection and transformation.
- Use `--output jsonl` with `--stream` when incremental DeepNews events are useful.
- Use human/table output only for a person reading the terminal.
- Result data is on stdout; diagnostics are on stderr. Do not parse diagnostics as data.
- Begin with `--limit 5` for article or story discovery unless the user requests broader coverage.
- Prefer exact UTC timestamps or explicit lookback windows for time-sensitive work.
- Preserve source names, URLs, publication dates, article/story IDs, and citations needed to audit
  the answer. Do not paste the entire raw response when a concise synthesis is enough.
- If results are empty or weak, say so; adjust one search dimension at a time rather than silently
  presenting unrelated results.

## Discovery

```bash
asknews <command> --help
asknews api list --output json
asknews api list --tag news --output json
asknews api list --safety high-cost --output json
asknews api <group> <operation> --help
```

Generated flags use kebab-case: OpenAPI `start_timestamp` becomes `--start-timestamp`. Use
schema-derived flags first and repeat array options when documented. Use `--param name=value` only
as an escape hatch.

Read [references/task-recipes.md](references/task-recipes.md) when the task needs advanced news
filters, research tuning, source-specific search, generated API operations, or mutations. Do not
load it for a straightforward search.

For exact command arguments and options, read
[references/commands/index.md](references/commands/index.md), then load only the relevant route
reference. These files are generated from the same Commander/OpenAPI metadata as `--help`.

## Authentication, cost, and safety

- Prefer OAuth for people and `ASKNEWS_API_KEY` for CI/agents. Avoid `--api-key` because command-line
  arguments can appear in process listings and shell history.
- If credentials are absent, ask the user to run `asknews auth login` or configure
  `ASKNEWS_API_KEY`; never request that they paste a secret into chat.
- A news search costs 1 credit when its time window starts within the last 48 hours and 5 credits
  when it starts earlier: `--hours-back` over 48, an older start date, an end date with no start,
  or `--strategy "news knowledge"` on `asknews api news search-news`. Keep requests for the latest
  news within 48 hours. The next rule applies before running a 5-credit search, even to widen it
  after weak results.
- Read-only does not mean free: `stories list` costs 10 credits, `stories get` 1, `web` 5 and `x` 10
  per non-empty page, `reddit` and `wiki` 1, and `research` (DeepNews) tokens plus its searches. Ask
  before every search or run that costs more than 1 credit, DeepNews and each repeat included. Do
  not ask where the user or a scheduled job named that command for that run or approved its cost.
- Treat graph, forecast, autofilter, full-text articles and labeled high-cost operations as costing
  over 1 credit. Keep scope narrow and do not automatically retry chargeable failures.
- Read-only retrieval that needs no question first may proceed when it directly answers the
  request. Creating, updating, deleting, sending, running, or triggering a resource requires clear
  user authorization.
- Before a mutation, inspect operation help, summarize the intended effect, and use `--yes` only
  after authorization. Never infer permission from access to credentials.

## Failure handling

- Unknown option or validation error: inspect the exact command's `--help`; do not guess enum values.
- `Stored OAuth session expired` (the sign-in has ended) or `Stored AskNews sign-in changed`, both
  exit code `3`: stop and ask the user before doing anything else. Run `asknews auth login` or repeat
  the command only after they agree. Never switch to another credential, account, or API key.
- API `401` (exit code `5`): authentication refused, not proof the sign-in ended; recheck `auth status`.
- `403`: the account or plan may not permit the operation; do not evade the restriction.
- `429`: report rate limiting and respect retry guidance; do not loop aggressively.
- Timeout or transient server error: retry 1-credit reads at most once unless the user asks for
  persistence. Do not automatically retry mutations or expensive research.
