import { afterEach, describe, expect, test, vi } from "vitest";
import type { CliConfig } from "../src/lib/config.js";
import { executeOperation } from "../src/lib/http.js";
import { manifest } from "../src/lib/operations.js";

const config: CliConfig = {
  apiUrl: "http://api.invalid/v1",
  authUrl: "http://auth.invalid",
  oauthClientId: "test",
  output: "json",
  configDir: "/tmp/asknews-cli-enum-parameters-test",
  timeoutMs: 1_000,
  noColor: true,
};

const cases = manifest.operations.flatMap((operation) =>
  operation.parameters
    .filter((parameter) => parameter.allowedValues !== undefined)
    .flatMap((parameter) =>
      (parameter.allowedValues ?? []).map((value) => ({
        operation,
        parameter,
        value: String(value),
      })),
    ),
);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every enum value in the committed manifest", () => {
  test("the manifest declares enum parameters", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  test.each(
    cases.map((c) => [`${c.operation.operationId} ${c.parameter.name}=${c.value}`, c]),
  )("%s is accepted", async (_label, { operation, parameter, value }) => {
    const fetchMock = vi.fn(
      async () =>
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const parameters: Record<string, unknown> = {};
    for (const required of operation.parameters.filter((p) => p.required)) {
      parameters[required.name] = String(required.allowedValues?.[0] ?? "x");
    }
    parameters[parameter.name] = value;

    await executeOperation(config, "key", operation, { parameters });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = String((fetchMock.mock.calls[0] as unknown[])[0]);
    if (parameter.location === "query") {
      expect(new URL(sent).searchParams.getAll(parameter.name)).toContain(value);
    }
  });
});
