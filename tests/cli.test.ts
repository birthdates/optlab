import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, it } from "node:test";

const CLI = join(process.cwd(), "dist", "src", "cli.js");

function runCLI(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

describe("CLI integration", () => {
  it("lists passes and examples as valid JSON", () => {
    const passes = JSON.parse(runCLI(["passes", "--json"]));
    assert.ok(Array.isArray(passes) && passes.length >= 7);

    const examples = JSON.parse(runCLI(["examples", "--json"]));
    assert.ok(Array.isArray(examples) && examples.length >= 6);
  });

  it("runs opt, verify, run, cfg, and regalloc subcommands", () => {
    const optOut = JSON.parse(runCLI(["opt", "licm-math", "-O3", "--json"]));
    assert.equal(optOut.allVerified, true);
    assert.ok(optOut.finalInstructions < optOut.initialInstructions);

    const runOut = JSON.parse(runCLI(["run", "constant-branch", "-O3", "--json"]));
    assert.equal(runOut.equivalent, true);
    assert.equal(runOut.returnValue, 126);

    const dotOut = runCLI(["cfg", "gcd", "--dot"]);
    assert.ok(dotOut.includes("digraph"));

    const raOut = JSON.parse(runCLI(["regalloc", "reg-pressure", "-k", "4", "--json"]));
    assert.ok(raOut.interference.nodes.length > 0);
  });
});
