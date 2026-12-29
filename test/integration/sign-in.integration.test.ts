import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  CredentialStore,
  type OAuthCredential,
  type StoredCredential,
} from "../../src/auth/store.js";
import { main } from "../../src/bin.js";

const ENDED = "Stored OAuth session expired. Run `asknews auth login` again.\n";
const CHANGED =
  "Stored AskNews sign-in changed while this command was running. Confirm which account or key to use, then run the command again.\n";

type Reply = (response: ServerResponse) => void | Promise<void>;

function json(status: number, body: unknown): Reply {
  return (response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
}

const refuse = (error: string, status = 400): Reply => json(status, { error });
const grant = (name: string): Reply =>
  json(200, { access_token: `${name}-access`, refresh_token: `${name}-refresh`, expires_in: 3600 });
const dropConnection: Reply = (response) => {
  response.socket?.destroy();
};

// The mocked issuer and API: one local server answers both.
let tokenReplies: Reply[] = [];
let pendingReplies: Promise<void>[] = [];
let refreshTokensSent: string[] = [];
let apiTokensSeen: string[] = [];
let acceptedTokens = new Set<string>();
let whileApiCallPending: (() => Promise<void>) | undefined;
let store: CredentialStore;
let configDir: string;
let server: ReturnType<typeof createServer>;
let stderr = "";

beforeEach(async () => {
  tokenReplies = [];
  pendingReplies = [];
  refreshTokensSent = [];
  apiTokensSeen = [];
  acceptedTokens = new Set();
  whileApiCallPending = undefined;
  stderr = "";
  let origin = "";
  server = createServer(async (request, response) => {
    if (request.url === "/.well-known/openid-configuration") {
      return json(200, {
        device_authorization_endpoint: `${origin}/device`,
        token_endpoint: `${origin}/token`,
      })(response);
    }
    if (request.url === "/token") {
      let body = "";
      for await (const chunk of request) body += chunk;
      refreshTokensSent.push(new URLSearchParams(body).get("refresh_token") ?? "");
      const reply = tokenReplies.shift() ?? refuse("unexpected_refresh");
      const pending = Promise.resolve(reply(response));
      pendingReplies.push(pending);
      return pending;
    }
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    apiTokensSeen.push(token);
    await whileApiCallPending?.();
    whileApiCallPending = undefined;
    return acceptedTokens.has(token)
      ? json(200, { ok: true })(response)
      : json(401, { detail: "Unauthorized" })(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing server address");
  origin = `http://127.0.0.1:${address.port}`;
  configDir = await mkdtemp(join(tmpdir(), "asknews-sign-in-"));
  store = new CredentialStore(configDir);
  vi.stubEnv("ASKNEWS_CONFIG_DIR", configDir);
  vi.stubEnv("ASKNEWS_API_URL", `${origin}/v1`);
  vi.stubEnv("ASKNEWS_AUTH_URL", origin);
  vi.stubEnv("ASKNEWS_API_KEY", undefined);
  vi.stubEnv("ASKNEWS_LOG_LEVEL", undefined);
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
});

afterEach(async () => {
  // A reply may still be about to write the credential file.
  await Promise.all(pendingReplies);
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(configDir, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<{ exitCode: number; stderr: string }> {
  process.exitCode = undefined;
  stderr = "";
  await main(["node", "asknews", ...(args.length ? args : ["request", "GET", "/ping"])]);
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { exitCode, stderr };
}

function signIn(name: string, overrides: Partial<OAuthCredential> = {}): OAuthCredential {
  return {
    type: "oauth",
    accessToken: `${name}-access`,
    refreshToken: `${name}-refresh`,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    signInId: "sign-in-a",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const credentialsPath = () => join(configDir, "credentials.json");
const storedFile = () => readFile(credentialsPath(), "utf8");

// The issuer answers only after another process has changed the credential file.
const changeThen = (change: () => Promise<unknown>, reply: Reply): Reply => {
  return async (response) => {
    await change();
    await reply(response);
  };
};

const refreshOutcomes: [string, Reply][] = [
  ["refused with invalid_grant", refuse("invalid_grant")],
  ["refused with invalid_request", refuse("invalid_request")],
  ["granted", grant("renewed")],
];

// Another sign-in ID beside one or both of the tokens the command holds.
const sharedTokens: [string, Partial<OAuthCredential>][] = [
  ["the access token", { accessToken: "first-access" }],
  ["the refresh token", { refreshToken: "first-refresh" }],
  ["both tokens", { accessToken: "first-access", refreshToken: "first-refresh" }],
];
const anotherSignIn = (tokens: Partial<OAuthCredential>) =>
  signIn("other", { signInId: "sign-in-b", ...tokens });

const unusableFiles: [string, string][] = [
  ["is not JSON", "{"],
  ["fails validation", '{"type":"oauth"}'],
];

describe.each(["before a call", "after a 401"])("an OAuth sign-in refreshed %s", (moment) => {
  // Before a call the access token has expired; after a 401 the API refuses an unexpired one.
  async function start(overrides: Partial<OAuthCredential> = {}): Promise<OAuthCredential> {
    const expiresAt = new Date(
      Date.now() + (moment === "before a call" ? -1_000 : 3_600_000),
    ).toISOString();
    const credential = signIn("first", { expiresAt, ...overrides });
    await store.write(credential);
    return credential;
  }

  const apiTokensBeforeRefresh = () => (moment === "before a call" ? [] : ["first-access"]);

  // Another process stores `credential` a moment after this one is refused.
  const refuseThenStore = (error: string, credential: StoredCredential): Reply => {
    return async (response) => {
      await refuse(error)(response);
      await sleep(150);
      await store.write(credential);
    };
  };

  async function expectFailure(reply: Reply | undefined, exitCode: number, message: string) {
    const before = await storedFile();
    if (reply) tokenReplies.push(reply);
    await expect(run()).resolves.toEqual({ exitCode, stderr: message });
    expect(await storedFile()).toBe(before);
    expect(apiTokensSeen).toEqual(apiTokensBeforeRefresh());
  }

  test("invalid_grant means the sign-in ended", async () => {
    await start();
    await expectFailure(refuse("invalid_grant"), 3, ENDED);
  });

  test("a missing refresh token means the sign-in ended", async () => {
    await start({ refreshToken: undefined });
    await expectFailure(undefined, 3, ENDED);
    expect(refreshTokensSent).toEqual([]);
  });

  test("invalid_request is temporary", async () => {
    await start();
    await expectFailure(refuse("invalid_request"), 4, "OAuth request failed: invalid_request\n");
  });

  test.each([
    ["a 503", json(503, {}), "OAuth request failed with HTTP 503\n"],
    [
      "a 503 naming invalid_grant",
      refuse("invalid_grant", 503),
      "OAuth request failed with HTTP 503\n",
    ],
    [
      "a 502 with no JSON",
      (response: ServerResponse) => {
        response.writeHead(502).end("<html>");
      },
      "Unable to contact AskNews OAuth\n",
    ],
    ["a network error", dropConnection, "Unable to contact AskNews OAuth\n"],
  ])("%s during the refresh exits 4", async (_name, reply, message) => {
    await start();
    await expectFailure(reply, 4, message);
  });

  // The last two are error codes of the CLI's own argument parser, which end a command silently.
  test.each([
    "invalid_client",
    "commander.version",
    "commander.helpDisplayed",
  ])("another refusal keeps its own message: %s", async (code) => {
    await start();
    await expectFailure(refuse(code, 401), 3, `OAuth request failed: ${code}\n`);
  });

  test.each([
    "invalid_grant",
    "invalid_request",
  ])("uses the renewal another process stores a moment after %s", async (error) => {
    await start();
    acceptedTokens.add("renewed-access");
    const renewal = signIn("renewed");
    tokenReplies.push(refuseThenStore(error, renewal));
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    expect(apiTokensSeen).toEqual([...apiTokensBeforeRefresh(), "renewed-access"]);
    expect(refreshTokensSent).toEqual(["first-refresh"]);
    expect(await store.read()).toEqual(renewal);
  });

  test("uses a renewal stored in the last interval of the wait", async () => {
    await start();
    acceptedTokens.add("renewed-access");
    const renewal = signIn("renewed");
    // Right after the first reread, store the renewal and move the clock past the deadline.
    const now = Date.now.bind(Date);
    let elapsed = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + elapsed);
    const read = CredentialStore.prototype.read;
    let refused = false;
    vi.spyOn(CredentialStore.prototype, "read").mockImplementation(async function (
      this: CredentialStore,
    ) {
      const stored = await read.call(this);
      if (refused) {
        refused = false;
        await store.write(renewal);
        elapsed = 2_000;
      }
      return stored;
    });
    tokenReplies.push(
      changeThen(async () => {
        refused = true;
      }, refuse("invalid_grant")),
    );
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    expect(apiTokensSeen).toEqual([...apiTokensBeforeRefresh(), "renewed-access"]);
  });

  test("recognises another process renewing a sign-in stored without an ID", async () => {
    // The winner runs this same CLI, so what it stores is what a real first refresh writes.
    await start({ signInId: undefined });
    acceptedTokens.add("renewed-access");
    tokenReplies.push(grant("renewed"));
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    const winner = (await store.read()) as OAuthCredential;

    await start({ signInId: undefined });
    apiTokensSeen = [];
    tokenReplies.push(refuseThenStore("invalid_grant", winner));
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    expect(apiTokensSeen).toEqual([...apiTokensBeforeRefresh(), "renewed-access"]);
    expect(await store.read()).toEqual(winner);
  });

  test.each([
    ["another account", "invalid_grant", signIn("other", { signInId: "sign-in-b" })],
    ["another account", "invalid_request", signIn("other", { signInId: "sign-in-b" })],
    ["a sign-in that has no ID", "invalid_grant", signIn("other", { signInId: undefined })],
    [
      "an API key",
      "invalid_grant",
      { type: "api_key", apiKey: "other-key", createdAt: new Date().toISOString() },
    ],
  ] satisfies [
    string,
    string,
    StoredCredential,
  ][])("does not use %s stored while it was refused with %s", async (_name, error, replacement) => {
    await start();
    acceptedTokens.add("other-access").add("other-key");
    tokenReplies.push(refuseThenStore(error, replacement));
    await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
    expect(apiTokensSeen).toEqual(apiTokensBeforeRefresh());
    expect(await store.read()).toEqual(replacement);
  });

  test("does not overwrite another account stored while the refresh succeeded", async () => {
    await start();
    const other = signIn("other", { signInId: "sign-in-b" });
    acceptedTokens.add("renewed-access").add("other-access");
    tokenReplies.push(async (response) => {
      await store.write(other);
      await grant("renewed")(response);
    });
    await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
    expect(apiTokensSeen).toEqual(apiTokensBeforeRefresh());
    expect(await store.read()).toEqual(other);
  });

  describe.each(sharedTokens)("another sign-in ID that shares %s", (_name, tokens) => {
    test.each(refreshOutcomes)("is not used when the refresh is %s", async (_outcome, reply) => {
      await start();
      const other = anotherSignIn(tokens);
      acceptedTokens.add("first-access").add("other-access").add("renewed-access");
      if (moment === "after a 401") acceptedTokens.delete("first-access");
      tokenReplies.push(changeThen(() => store.write(other), reply));
      await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
      expect(apiTokensSeen).toEqual(apiTokensBeforeRefresh());
      expect(await store.read()).toEqual(other);
    });
  });

  describe.each(unusableFiles)("a credential file that %s on a reread", (_name, content) => {
    test.each(refreshOutcomes)("is left as it is when the refresh is %s", async (_o, reply) => {
      await start();
      tokenReplies.push(changeThen(() => writeFile(credentialsPath(), content), reply));
      await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
      expect(apiTokensSeen).toEqual(apiTokensBeforeRefresh());
      expect(await storedFile()).toBe(content);
    });
  });

  test("another file error on a reread is not reported as a changed sign-in", async () => {
    await start();
    const replaceWithDirectory = async () => {
      await rm(credentialsPath());
      await mkdir(credentialsPath());
    };
    tokenReplies.push(changeThen(replaceWithDirectory, refuse("invalid_grant")));
    const result = await run();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("EISDIR");
  });

  test("a sign-in stored without an ID keeps refreshing and then keeps one ID", async () => {
    await start({ signInId: undefined });
    acceptedTokens.add("second-access").add("third-access");
    tokenReplies.push(grant("second"));
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    const second = (await store.read()) as OAuthCredential;
    expect(second).toMatchObject({ refreshToken: "second-refresh", signInId: expect.any(String) });

    await store.write({ ...second, expiresAt: new Date(Date.now() - 1_000).toISOString() });
    tokenReplies.push(grant("third"));
    await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
    expect(await store.read()).toMatchObject({
      refreshToken: "third-refresh",
      signInId: second.signInId,
    });
    expect(refreshTokensSent).toEqual(["first-refresh", "second-refresh"]);
  });
});

test("a streaming request reports an ended sign-in after a 401", async () => {
  await store.write(signIn("first"));
  tokenReplies.push(refuse("invalid_grant"));
  await expect(run("research", "question", "--output", "jsonl")).resolves.toEqual({
    exitCode: 3,
    stderr: ENDED,
  });
  expect(apiTokensSeen).toEqual(["first-access"]);
});

test("an account signed in while the API call was pending is not used after its 401", async () => {
  await store.write(signIn("first"));
  const other = signIn("other", { signInId: "sign-in-b" });
  acceptedTokens.add("other-access");
  whileApiCallPending = () => store.write(other);
  await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
  expect(apiTokensSeen).toEqual(["first-access"]);
  expect(refreshTokensSent).toEqual([]);
  expect(await store.read()).toEqual(other);
});

test.each(
  sharedTokens,
)("another sign-in ID that shares %s is not refreshed from after a 401", async (_name, tokens) => {
  await store.write(signIn("first"));
  const other = anotherSignIn(tokens);
  whileApiCallPending = () => store.write(other);
  await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
  expect(refreshTokensSent).toEqual([]);
  expect(await store.read()).toEqual(other);
});

test.each(
  unusableFiles,
)("a credential file that %s when the API answers 401 is left as it is", async (_name, content) => {
  await store.write(signIn("first"));
  whileApiCallPending = () => writeFile(credentialsPath(), content);
  await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
  expect(refreshTokensSent).toEqual([]);
  expect(await storedFile()).toBe(content);
});

test.each(
  unusableFiles,
)("a credential file that %s on the first read fails as before", async (_name, content) => {
  await writeFile(credentialsPath(), content);
  const result = await run();
  expect(result.exitCode).toBe(1);
  expect(result.stderr).not.toBe(CHANGED);
  expect(apiTokensSeen).toEqual([]);
  expect(await storedFile()).toBe(content);
});

test("a renewal stored while the API call was pending is refreshed from after its 401", async () => {
  await store.write(signIn("first"));
  acceptedTokens.add("third-access");
  whileApiCallPending = () => store.write(signIn("second"));
  tokenReplies.push(grant("third"));
  await expect(run()).resolves.toEqual({ exitCode: 0, stderr: "" });
  expect(refreshTokensSent).toEqual(["second-refresh"]);
  expect(apiTokensSeen).toEqual(["first-access", "third-access"]);
});

test("a logout during the request is reported as a changed sign-in", async () => {
  await store.write(signIn("first"));
  tokenReplies.push(async (response) => {
    await store.clear();
    await grant("renewed")(response);
  });
  await expect(run()).resolves.toEqual({ exitCode: 3, stderr: CHANGED });
  await expect(store.read()).resolves.toBeNull();
});

test.each([
  "environment",
  "stored",
])("a refused %s API key exits 5 and never triggers a refresh", async (source) => {
  if (source === "environment") {
    vi.stubEnv("ASKNEWS_API_KEY", "refused-key");
    await store.write(signIn("first"));
  } else {
    await store.write({
      type: "api_key",
      apiKey: "refused-key",
      createdAt: new Date().toISOString(),
    });
  }
  const before = await storedFile();
  await expect(run()).resolves.toEqual({
    exitCode: 5,
    stderr: "AskNews API returned 401: Unauthorized\n",
  });
  expect(refreshTokensSent).toEqual([]);
  expect(await storedFile()).toBe(before);
});
