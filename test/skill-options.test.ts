import { readFile } from "node:fs/promises";
import type { Command } from "commander";
import { describe, expect, test } from "vitest";
import { buildCli } from "../src/cli.js";

// The skill tells an agent to run these commands without reading `--help` first, so every
// option it lists must exist on the command it is listed for.
async function listedOptions(): Promise<Array<{ command: string[]; options: string[] }>> {
  const skill = await readFile(new URL("../skills/asknews-cli/SKILL.md", import.meta.url), "utf8");
  const section = skill.split("## Common options")[1]?.split("\n## ")[0] ?? "";
  return section
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .flatMap((line) => {
      const [, commands = "", options = ""] = line.split("|");
      return [...commands.matchAll(/`([a-z ]+?)(?: ["<-][^`]*)?`/g)].map((match) => ({
        command: (match[1] ?? "").trim().split(" "),
        options: [...options.matchAll(/`(--[a-z-]+)/g)].map((option) => option[1] ?? ""),
      }));
    });
}

function find(root: Command, path: string[]): Command | undefined {
  return path.reduce<Command | undefined>(
    (parent, name) => parent?.commands.find((command) => command.name() === name),
    root,
  );
}

describe("options listed in the agent skill", () => {
  test("exist on their command", async () => {
    const rows = await listedOptions();
    expect(rows.map((row) => row.command.join(" ")).sort()).toEqual(
      ["news search", "reddit", "stories get", "stories list", "web", "wiki", "x"].sort(),
    );
    const program = buildCli();
    for (const row of rows) {
      const known = find(program, row.command)?.options.map((option) => option.long) ?? [];
      expect(row.options.length).toBeGreaterThan(0);
      for (const option of row.options) expect(known, row.command.join(" ")).toContain(option);
    }
  });
});
