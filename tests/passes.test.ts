import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCFG,
  constructModuleSSA,
  lowerProgram,
  parse,
  runModule,
  verifyModule,
} from "../src/core/index.js";
import {
  cfgSimplifyPass,
  copyPropPass,
  dcePass,
  gvnPass,
  licmPass,
  runPipeline,
  sccpPass,
  simplifyPass,
} from "../src/passes/index.js";

function compileSSA(src: string) {
  return constructModuleSSA(lowerProgram(parse(src)));
}

describe("optimization passes", () => {
  it("simplifyPass folds constants and strength-reduces power-of-two multiplies", () => {
    const mod = compileSSA(`
      fn f(x) {
        let a = x * 8;
        let b = x + 0;
        let c = x - x;
        let d = 6 * 7;
        return a + b + c + d;
      }
    `);
    const res = runPipeline(mod, [simplifyPass]);
    assert.equal(res.allVerified, true);
    assert.ok(res.totalTransformations >= 4);
    const hasShl = res.final.functions[0].blocks.some((b) =>
      b.instructions.some((i) => i.op === "bin" && i.binop === "shl"),
    );
    assert.equal(hasShl, true);
    assert.equal(
      runModule(mod, { args: [5] }).returnValue,
      runModule(res.final, { args: [5] }).returnValue,
    );
  });

  it("sccpPass eliminates dead branch and computes constant return", () => {
    const mod = compileSSA(`
      fn main() {
        let flag = false;
        let x = 10;
        if (flag) {
          x = 999;
          print(x);
        } else {
          x = x * 4 + 2;
        }
        return x;
      }
    `);
    const res = runPipeline(mod, [sccpPass, copyPropPass, dcePass, cfgSimplifyPass]);
    assert.equal(res.allVerified, true);
    assert.equal(res.finalBlocks, 1);
    assert.equal(runModule(res.final).returnValue, 42);
    assert.deepEqual(runModule(res.final).output, []);
  });

  it("gvnPass eliminates commutative redundant subexpressions", () => {
    const mod = compileSSA(`
      fn f(a, b) {
        let x = a + b;
        let y = b + a;
        return x * y;
      }
    `);
    const res = runPipeline(mod, [gvnPass]);
    assert.equal(res.allVerified, true);
    assert.ok(res.totalTransformations >= 1);
    assert.equal(
      runModule(mod, { args: [3, 4] }).returnValue,
      runModule(res.final, { args: [3, 4] }).returnValue,
    );
  });

  it("licmPass hoists loop-invariant instructions out of a loop", () => {
    const mod = compileSSA(`
      fn f(n, a, b) {
        let sum = 0;
        for (let i = 0; i < n; i = i + 1) {
          let inv = a * b + 7;
          sum = sum + i + inv;
        }
        return sum;
      }
    `);
    const cfgBefore = buildCFG(mod.functions[0]);
    const loopBefore = cfgBefore.loops[0];
    const loopInstBefore = [...loopBefore.blocks].reduce(
      (acc, lbl) => acc + cfgBefore.blockMap.get(lbl)!.instructions.length,
      0,
    );

    const res = runPipeline(mod, [licmPass]);
    assert.equal(res.allVerified, true);
    assert.equal(verifyModule(res.final).valid, true);
    assert.ok(res.totalTransformations >= 1);

    const cfgAfter = buildCFG(res.final.functions[0]);
    const loopAfter = cfgAfter.loops[0];
    const loopInstAfter = [...loopAfter.blocks].reduce(
      (acc, lbl) => acc + cfgAfter.blockMap.get(lbl)!.instructions.length,
      0,
    );
    assert.ok(loopInstAfter < loopInstBefore, `expected fewer insts in loop: ${loopInstAfter} < ${loopInstBefore}`);
    assert.equal(
      runModule(mod, { args: [8, 3, 5] }).returnValue,
      runModule(res.final, { args: [8, 3, 5] }).returnValue,
    );
  });
});
