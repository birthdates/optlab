import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCFG,
  cnst,
  constructModuleSSA,
  lowerProgram,
  parse,
  verifyFunction,
  verifyModule,
} from "../src/core/index.js";

describe("CFG & SSA construction", () => {
  it("computes dominators, dominance frontiers, and natural loops for a while loop", () => {
    const mod = constructModuleSSA(
      lowerProgram(
        parse(`
          fn gcd(a, b) {
            while (b != 0) {
              let t = b;
              b = a % b;
              a = t;
            }
            return a;
          }
        `),
      ),
    );
    const fn = mod.functions[0];
    const cfg = buildCFG(fn);

    assert.equal(cfg.entry, "entry");
    assert.equal(cfg.idom.get("entry"), null);
    assert.equal(cfg.loops.length, 1);
    assert.ok(cfg.loops[0].blocks.size >= 2);
    assert.ok(fn.isSSA);

    // Loop header must contain phi nodes for carried variables a and b.
    const header = cfg.blockMap.get(cfg.loops[0].header)!;
    const phis = header.instructions.filter((i) => i.op === "phi");
    assert.ok(phis.length >= 2);

    const verification = verifyModule(mod);
    assert.equal(verification.valid, true, JSON.stringify(verification.errors));
  });

  it("verifier detects duplicate SSA definitions", () => {
    const mod = constructModuleSSA(
      lowerProgram(parse("fn f(x) { return x + 1; }")),
    );
    const fn = mod.functions[0];
    const block = fn.blocks[0];
    block.instructions.unshift({
      id: 999,
      op: "copy",
      dest: fn.params[0],
      src: cnst(7),
    });
    const res = verifyFunction(fn);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.message.includes("defined more than once")));
  });
});
