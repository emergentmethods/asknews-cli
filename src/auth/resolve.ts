import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { CliConfig } from "../lib/config.js";
import { AuthError, NetworkError } from "../lib/errors.js";
import type { TokenRefresher } from "../lib/types.js";
import { OAuthRefusal, refreshOAuth } from "./oauth.js";
import { CredentialStore, type OAuthCredential, type StoredCredential } from "./store.js";

const SIGN_IN_ENDED = "Stored OAuth session expired. Run `asknews auth login` again.";
const SIGN_IN_CHANGED =
  "Stored AskNews sign-in changed while this command was running. Confirm which account or key to use, then run the command again.";

// How long a refused refresh waits for another process to store the renewal that beat it.
const RENEWAL_WAIT_MS = 2_000;
const RENEWAL_POLL_MS = 100;

export interface ResolvedCredential {
  token: string;
  source: "flag-or-env" | "stored-api-key" | "stored-oauth";
  // Set only for stored OAuth sessions: renews the token so the HTTP layer can retry a 401.
  refresh?: TokenRefresher;
}

export async function resolveCredential(config: CliConfig): Promise<ResolvedCredential> {
  if (config.apiKey) {
    return { token: config.apiKey, source: "flag-or-env" };
  }
  const store = new CredentialStore(config.configDir);
  const stored = await store.read();
  if (!stored) {
    throw new AuthError("Not authenticated. Run `asknews auth login` or set ASKNEWS_API_KEY.");
  }
  if (stored.type === "api_key") {
    return { token: stored.apiKey, source: "stored-api-key" };
  }
  let signIn = isExpiring(stored) ? await renew(config, store, stored) : stored;
  return {
    token: signIn.accessToken,
    source: "stored-oauth",
    refresh: async () => {
      signIn = await renew(config, store, requireSameSignIn(signIn, await reread(store)));
      return signIn.accessToken;
    },
  };
}

async function renew(
  config: CliConfig,
  store: CredentialStore,
  signIn: OAuthCredential,
): Promise<OAuthCredential> {
  if (!signIn.refreshToken) {
    throw new AuthError(SIGN_IN_ENDED);
  }
  let refreshed: OAuthCredential;
  try {
    refreshed = await refreshOAuth(config, signIn.refreshToken);
  } catch (error) {
    if (
      !(error instanceof OAuthRefusal) ||
      (error.oauthCode !== "invalid_grant" && error.oauthCode !== "invalid_request")
    ) {
      throw error;
    }
    const replacement = await awaitReplacement(store, signIn);
    if (replacement !== undefined) {
      return requireSameSignIn(signIn, replacement);
    }
    if (error.oauthCode === "invalid_grant") {
      throw new AuthError(SIGN_IN_ENDED);
    }
    throw new NetworkError(error.message);
  }
  // A login or logout may have run while the issuer answered; do not overwrite it.
  requireSameSignIn(signIn, await reread(store));
  const renewed = { ...refreshed, signInId: signInIdOf(signIn) };
  await store.write(renewed);
  return renewed;
}

// The stored credential once it differs from the one held, or undefined if it never does.
async function awaitReplacement(
  store: CredentialStore,
  held: OAuthCredential,
): Promise<StoredCredential | null | undefined> {
  const deadline = Date.now() + RENEWAL_WAIT_MS;
  for (;;) {
    const isLastRead = Date.now() >= deadline;
    const stored = await reread(store);
    if (
      stored?.type !== "oauth" ||
      haveDifferentIds(held, stored) ||
      stored.accessToken !== held.accessToken ||
      stored.refreshToken !== held.refreshToken
    ) {
      return stored;
    }
    if (isLastRead) return undefined;
    await sleep(RENEWAL_POLL_MS);
  }
}

// A file that no longer parses or validates cannot be shown to hold the same sign-in.
async function reread(store: CredentialStore): Promise<StoredCredential | null> {
  try {
    return await store.read();
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      throw new AuthError(SIGN_IN_CHANGED);
    }
    throw error;
  }
}

// Never hands a command another account or credential than the sign-in it started with.
function requireSameSignIn(
  held: OAuthCredential,
  stored: StoredCredential | null,
): OAuthCredential {
  if (
    stored?.type === "oauth" &&
    !haveDifferentIds(held, stored) &&
    (stored.accessToken === held.accessToken ||
      (held.refreshToken && stored.refreshToken === held.refreshToken) ||
      (stored.signInId && stored.signInId === signInIdOf(held)))
  ) {
    return stored;
  }
  throw new AuthError(SIGN_IN_CHANGED);
}

function haveDifferentIds(held: OAuthCredential, stored: OAuthCredential): boolean {
  return Boolean(held.signInId && stored.signInId && held.signInId !== stored.signInId);
}

// A sign-in stored without an ID is named after the refresh token it is first renewed from, so a
// process still holding that token recognises the renewal.
function signInIdOf({ signInId, refreshToken }: OAuthCredential): string | undefined {
  if (signInId) return signInId;
  return refreshToken ? createHash("sha256").update(refreshToken).digest("hex") : undefined;
}

function isExpiring({ expiresAt }: OAuthCredential): boolean {
  return expiresAt !== undefined && Date.parse(expiresAt) <= Date.now() + 60_000;
}
