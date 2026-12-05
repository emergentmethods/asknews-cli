import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import type { OperationManifest } from "../src/lib/types.js";

const execFileAsync = promisify(execFile);

const mixedSchema = {
  openapi: "3.1.0",
  info: { title: "AskNews API", version: "0.0.0-fixture" },
  paths: {
    "/v1/news/search": {
      get: { operationId: "search_news", tags: ["news"], security: [{ APIKey: ["news"] }] },
    },
    "/v1/distribution/domains": {
      get: {
        operationId: "find_domains",
        tags: ["distribution"],
        security: [{ APIKey: ["distribution", "internal"] }],
      },
    },
    "/v1/ping": { get: { operationId: "ping", tags: ["other"] } },
  },
};

test("the generator emits commands for public operations and none for internal-scope operations", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(mixedSchema));
  });
  const workdir = await mkdtemp(join(tmpdir(), "asknews-generate-openapi-"));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    await execFileAsync(
      resolve("node_modules/.bin/tsx"),
      [resolve("scripts/generate-openapi.ts")],
      {
        cwd: workdir,
        timeout: 4_000,
        env: { ...process.env, ASKNEWS_SCHEMA_URL: `http://127.0.0.1:${port}/openapi.json` },
      },
    );

    const manifest = JSON.parse(
      await readFile(join(workdir, "src/generated/operations.json"), "utf8"),
    ) as OperationManifest;
    expect(manifest.operations.map((operation) => operation.operationId).sort()).toEqual([
      "ping",
      "search_news",
    ]);
  } finally {
    server.close();
    await rm(workdir, { recursive: true, force: true });
  }
});
