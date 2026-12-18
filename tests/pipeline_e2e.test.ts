import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  constructModuleSSA,
  lowerProgram,
  parse,
  runModule,
} from "../src/core/index.js";
import { EXAMPLES } from "../src/examples.js";
import { getPresetPasses, runPipeline, type OptLevel } from "../src/passes/index.js";

describe("end-to-end semantic equivalence", () => {
  const levels: OptLevel[] = ["O0", "O1", "O2", "O3"];

  for (const ex of EXAMPLES) {
    it(`preserves semantics & SSA invariants for example '${ex.id}' across O0-O3`, () => {
      const base = constructModuleSSA(lowerProgram(parse(ex.source)));
      const expected = runModule(base, { entry: ex.entry, args: ex.args });

      for (const level of levels) {
        const res = runPipeline(base, getPresetPasses(level), {
          verifyEach: true,
          iterateToFixpoint: level === "O3",
        });
        assert.equal(res.allVerified, true, `${ex.id} @ ${level} failed SSA verification`);
        const actual = runModule(res.final, { entry: ex.entry, args: ex.args });
        assert.equal(actual.returnValue, expected.returnValue, `${ex.id} @ ${level} return mismatch`);
        assert.deepEqual(actual.output, expected.output, `${ex.id} @ ${level} stdout mismatch`);
      }
    });
  }

  it("handles recursion, short-circuit logic, break/continue, and ternary", () => {
    const src = `
      fn fact(n) {
        if (n <= 1) { return 1; }
        return n * fact(n - 1);
      }

      fn main() {
        let a = 0 && (10 / 0);
        let b = 1 || (10 / 0);
        let acc = 0;
        for (let i = 0; i < 10; i = i + 1) {
          if (i == 3) { continue; }
          if (i == 6) { break; }
          acc = acc + i;
        }
        return fact(5) + (b ? acc : 0) + a;
      }
    `;
    const base = constructModuleSSA(lowerProgram(parse(src)));
    const expected = runModule(base);
    assert.equal(expected.returnValue, 120 + (0 + 1 + 2 + 4 + 5));

    const opt = runPipeline(base, getPresetPasses("O3"), { verifyEach: true, iterateToFixpoint: true });
    assert.equal(opt.allVerified, true);
    assert.equal(runModule(opt.final).returnValue, expected.returnValue);
  });
});
