import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { installAgentSkills } from "../src/commands/skills.js";

describe("agent skill installation", () => {
  test("installs the embedded skill project-locally", async () => {
    const project = await mkdtemp(join(tmpdir(), "asknews-skill-"));
    const installed = await installAgentSkills("project", project);
    expect(installed).toEqual([join(project, ".agents", "skills", "asknews-cli")]);
    expect(await readFile(join(installed[0] ?? "", "SKILL.md"), "utf8")).toContain(
      "name: asknews-cli",
    );
    expect(
      await readFile(join(installed[0] ?? "", "references", "task-recipes.md"), "utf8"),
    ).toContain("## DeepNews research");
    expect(
      await readFile(join(installed[0] ?? "", "references", "commands", "news.md"), "utf8"),
    ).toContain("asknews news search");
    const skill = await readFile(join(installed[0] ?? "", "SKILL.md"), "utf8");
    expect(skill).toContain("Select the command");
    expect(skill).toContain("references/task-recipes.md");
    expect(skill).toContain("references/commands/index.md");
    expect(skill).toContain("straightforward search");
    expect(skill).toContain("Never infer permission from access to credentials");
    expect(skill).toContain("Stored OAuth session expired");
    expect(skill).toContain("Stored AskNews sign-in changed");
    expect(skill).toContain("Never switch to another credential, account, or API key");
    expect(skill).toContain("older than 0.3.4");
    const prose = skill.replace(/\s+/g, " ");
    expect(prose).toContain("not a way to track one company or person");
    expect(prose).toContain(
      "always say so in the answer, with its version and path, even when a newer copy worked",
    );
    expect(prose).toContain("before running a 5-credit search");
    expect(prose).toContain("`stories list` costs 10 credits");
    expect(prose).toContain(
      "before every search or run that costs more than 1 credit, DeepNews and each repeat included",
    );
    expect(prose).toContain("named that command for that run or approved its cost");
  });

  test("uses ASKNEWS_AGENT_HOME for global installation", async () => {
    const home = await mkdtemp(join(tmpdir(), "asknews-agent-home-"));
    await mkdir(join(home, ".agents"), { recursive: true });
    const previous = process.env.ASKNEWS_AGENT_HOME;
    process.env.ASKNEWS_AGENT_HOME = home;
    try {
      await expect(installAgentSkills("global", process.cwd())).resolves.toEqual([
        join(home, ".agents", "skills", "asknews-cli"),
      ]);
    } finally {
      if (previous === undefined) delete process.env.ASKNEWS_AGENT_HOME;
      else process.env.ASKNEWS_AGENT_HOME = previous;
    }
  });
});
