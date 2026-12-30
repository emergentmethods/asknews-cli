---
name: asknews-cli
description: Use the AskNews CLI for current or historical news retrieval, top stories, multi-source DeepNews research, web/Reddit/Wikipedia/X search, alerts, and any customer-facing AskNews API operation. Use when an agent needs sourced real-world information, news context, structured AskNews data, or safe AskNews automation.
---

# AskNews CLI

Use `asknews` instead of constructing HTTP requests. The CLI handles authentication, schema-derived
parameters, API errors, output formats, and mutation safeguards.

## Workflow

1. Select the narrowest command family that answers the request. When the request has several
   parts, each part gets its own command, in the order the user gave.
2. Run it directly. Do not start with `--version`, `auth status`, or `--help`: a missing install,
   missing credentials, or a wrong option is reported by the command itself, with what to do next.
   If `asknews` is not installed, tell the user how to install it; do not invent an API fallback.
3. Run a command's `--help` when you need an option that is not listed under "Common options", or
   after a validation error. The installed help is authoritative because it is generated from the
   current OpenAPI schema.
4. Start with a small result set, inspect structured output, then broaden only when needed.
5. Report the answer with dates and source provenance. Distinguish retrieved facts from your own
   synthesis.

## Select the command

| Need | Use |
| --- | --- |
| Current or historical articles, and anything about a company, person, brand or product | `asknews news search` |
| The most newsworthy world events, clustered into high-level narratives | `asknews stories list` (10 credits) to find the cluster, then `stories get <uuid>` for how it developed |
| A synthesized answer across multiple sources | `asknews research` |
| Background, a definition, or how something works | `asknews wiki` |
| An organization's own page, or a page the user names | `asknews web` with `--domains` |
| What people are saying on Reddit or X (Twitter) | `asknews reddit`, `asknews x` |
| Existing monitoring configuration | `asknews alerts` |
| A less common public API capability | `asknews api list`, then a generated command |
| An API path with no generated command | `asknews request` as a last resort |

Use article search when the user needs evidence or a source set, and to research or track a
company, person, brand or product. Use stories only to understand the most newsworthy events:
they are high-level narratives, not a way to track one company or person. Use DeepNews only when
synthesis is requested or materially useful; it is slower and potentially more expensive than
retrieval.

## Common options

| Command | Options |
| --- | --- |
| `news search "<query>"` | `--limit`, `--start-datetime`, `--end-datetime`, `--hours-back`, `--languages <code>`, `--countries US`, `--categories Technology`, `--domain-url`, `--bad-domain-url`, `--string-guarantee "<exact name>"`, `--podcasts none` |
| `stories list --query "<query>"` | `--limit`, `--start-datetime`, `--end-datetime`, `--hours-back`, `--sort-by` |
| `stories get <uuid>` | `--max-updates`, `--max-articles` |
| `web "<query>"` | `--domains`, `--start-datetime`, `--end-datetime`, `--hours-back` |
| `wiki "<query>"`, `reddit "<query>"` | `--limit` |
| `x "<expression>"` | `--start-datetime`, `--end-datetime`, `--lookback` (hours) |

Datetimes are ISO 8601 in UTC, such as `2026-01-31T00:00:00Z`.

For a question about one person, search their full name in its usual English spelling and pass it
to `--string-guarantee`; if you only know their role, find the current name first. The match is
literal, so if little or nothing comes back, try another spelling or drop the option before saying
there is no news. Add `--languages` only when the user wants sources in one language: titles and
summaries come back in English anyway, and a company's news is often in its home language.

## Output and context discipline

- Use `--output json` for agent inspection and transformation.
- Use `--output jsonl` with `--stream` when incremental DeepNews events are useful.
- Use human/table output only for a person reading the terminal.
- Result data is on stdout; diagnostics are on stderr. Do not parse diagnostics as data.
- When the user asks for a number of items, pass that number as `--limit`. Otherwise begin with
  `--limit 5` for article or story discovery.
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
  or `--strategy "news knowledge"` on `asknews api news search-news`. For the latest news, stay
  within 48 hours. When the request needs older news, search it without asking.
- Read-only does not mean free: `stories list` costs 10 credits, `stories get` 1, `web` 5 and `x` 10
  per non-empty page, `reddit` and `wiki` 1, and `research` (DeepNews) tokens plus its searches.
  Choose the cheapest command that answers the request and avoid needless repeats, but do not stop
  to ask about cost: this CLI also runs in unattended jobs.
- Treat graph, forecast, autofilter, full-text articles and labeled high-cost operations as costing
  over 1 credit. Keep scope narrow and do not automatically retry chargeable failures.
- Read-only retrieval may proceed when it directly answers the request. Creating, updating,
  deleting, sending, running, or triggering a resource requires clear user authorization.
- Before a mutation, inspect operation help, summarize the intended effect, and use `--yes` only
  after authorization. Never infer permission from access to credentials.

## Failure handling

- Unknown option or validation error: inspect the exact command's `--help`; do not guess enum values.
- A command or option listed in this skill is unknown: the `asknews` on the PATH may be
  older than 0.3.4. Check `asknews --version` and look for a newer copy (`which -a asknews`,
  `~/.local/bin`, `bin` under `npm prefix -g`). Use a newer copy by its full path, else use the old
  one's `--help`, and name the old copy's version and path in the answer. Do not upgrade or remove
  anything unless the user asks.
- `Stored OAuth session expired` (the sign-in has ended) or `Stored AskNews sign-in changed`, both
  exit code `3`: stop and ask the user before doing anything else. Run `asknews auth login` or repeat
  the command only after they agree. Never switch to another credential, account, or API key.
- API `401` (exit code `5`): authentication refused, not proof the sign-in ended; recheck `auth status`.
- `403`: the account or plan may not permit the operation; do not evade the restriction.
- `429`: report rate limiting and respect retry guidance; do not loop aggressively.
- Timeout or transient server error: retry read-only work at most once unless the user asks for
  persistence. Do not automatically retry mutations or expensive research.
