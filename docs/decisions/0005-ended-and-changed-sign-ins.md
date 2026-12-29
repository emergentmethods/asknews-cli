# 0005 — Ended and changed OAuth sign-ins

**Status:** Accepted · **Date:** 2026-12-28 · **Supersedes / Superseded by:** supersedes the "Token refresh" section of 0002

## Context

A browser sign-in ends when its refresh token is no longer accepted. 0002 surfaced the original
`401` when a reactive refresh failed, so an ended sign-in looked like a refused API request, and a
refused proactive refresh printed only the OAuth error code. An agent could not tell that it had to
ask its user to sign in again. Several processes also share one credential file: one can renew the
sign-in while another is refused, and a login can replace it with another account at any time.
Nothing in the stored credential said which sign-in it belonged to.

## Options considered

1. **Compare token claims (`sub`):** needs the CLI to decode tokens it otherwise treats as opaque,
   and cannot tell two sign-ins of one account apart.
2. **Compare `createdAt`:** every refresh resets it.
3. **A stored sign-in ID**, written at login and copied through every refresh.

## Decision

Store `signInId` with each OAuth credential: a random UUID written at device login and copied
through every refresh. A sign-in stored before this field existed is named, on its first refresh,
after the SHA-256 of the refresh token it was renewed from, so only a process that held that token
recognizes the renewal.

The refresh rule is the same before a request and after a `401`:

- A stored credential that differs from the one a command holds is used only if it is a renewal of
  the same sign-in. Otherwise, including when that cannot be told, the command stops and reports
  that the stored sign-in changed (exit 3). This also applies to a refresh that succeeds after the
  stored credential was replaced: its result is not written. Two different sign-in IDs always mean
  a changed sign-in, even when a token matches.
- On `invalid_grant` or `invalid_request`, the CLI rereads the stored credential for up to two
  seconds in case another process is renewing it. If nothing changed, `invalid_grant` means the
  sign-in ended (exit 3) and `invalid_request` is temporary (exit 4).
- A missing refresh token also means the sign-in ended.
- A network error or `5xx` exits 4. Any other refusal keeps its own message.
- A failed reactive refresh reports its own error instead of the original `401`.

A refresh never deletes the stored credential. API keys are never refreshed.

## Consequences

A command whose refresh after a `401` fails now exits 3 or 4 where it exited 5. An older CLI
release ignores `signInId` and drops it when it refreshes. A concurrent newer process can then
recognize the sign-in only by a token it still shares with the stored one, and otherwise reports a
changed sign-in instead of guessing. Refreshes are still not serialized across processes.
