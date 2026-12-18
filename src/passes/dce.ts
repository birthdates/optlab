import {
  getInstDest,
  getInstUseRegs,
  isTerminator,
  type IRFunction,
  type Instruction,
} from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

function isCritical(inst: Instruction): boolean {
  if (isTerminator(inst)) return true;
  if (inst.op === "call" && inst.hasSideEffects) return true;
  return false;
}

/**
 * Mark-sweep Dead Code Elimination over SSA instructions.
 */
export const dcePass: OptimizationPass = {
  id: "dce",
  name: "Dead Code Elimination",
  description: "Marks terminators and side-effecting calls as live, propagates liveness backwards through def-use chains, and sweeps dead instructions.",
  run(fn: IRFunction): PassStats {
    if (!fn.isSSA) {
      return { changed: false, transformations: 0, notes: ["skipped (requires SSA)"] };
    }

    const defInst = new Map<string, Instruction>();
    const live = new Set<Instruction>();
    const worklist: Instruction[] = [];

    for (const b of fn.blocks) {
      for (const inst of b.instructions) {
        const dest = getInstDest(inst);
        if (dest) defInst.set(dest, inst);
        if (isCritical(inst)) {
          live.add(inst);
          worklist.push(inst);
        }
      }
    }

    while (worklist.length > 0) {
      const inst = worklist.pop()!;
      for (const r of getInstUseRegs(inst)) {
        const def = defInst.get(r);
        if (def && !live.has(def)) {
          live.add(def);
          worklist.push(def);
        }
      }
    }

    let removed = 0;
    const notes: string[] = [];
    for (const b of fn.blocks) {
      b.instructions = b.instructions.filter((inst) => {
        if (live.has(inst)) return true;
        removed++;
        const d = getInstDest(inst);
        if (d && notes.length < 10) {
          notes.push(`removed dead %${d} (${inst.op}) in ${b.label}`);
        }
        return false;
      });
    }

    return { changed: removed > 0, transformations: removed, notes };
  },
};
