import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateRegisters,
  constructModuleSSA,
  lowerProgram,
  parse,
} from "../src/core/index.js";

describe("Chaitin-Briggs register allocation", () => {
  it("assigns distinct colors to all interfering virtual registers", () => {
    const mod = constructModuleSSA(
      lowerProgram(
        parse(`
          fn stress(a, b, c, d) {
            let v1 = a + b;
            let v2 = b + c;
            let v3 = c + d;
            let v4 = d + a;
            let v5 = v1 * v2;
            let v6 = v3 * v4;
            return v5 + v6 + v1 + v2 + v3 + v4;
          }
        `),
      ),
    );
    const fn = mod.functions[0];
    const ra = allocateRegisters(fn, 12);
    assert.equal(ra.spilled.length, 0);

    for (const [u, v] of ra.interference.edges) {
      assert.notEqual(
        ra.coloring[u],
        ra.coloring[v],
        `interfering regs ${u} and ${v} share color R${ra.coloring[u]}`,
      );
    }
  });

  it("reports spills when register count K is smaller than live pressure", () => {
    const mod = constructModuleSSA(
      lowerProgram(
        parse(`
          fn stress(a, b, c, d) {
            let v1 = a + b;
            let v2 = b + c;
            let v3 = c + d;
            let v4 = d + a;
            return (v1 + v2) + (v3 + v4) + (a + b + c + d);
          }
        `),
      ),
    );
    const ra = allocateRegisters(mod.functions[0], 2);
    assert.ok(ra.spilled.length > 0);
    assert.ok(ra.registerPressure >= 4);
  });
});
