import { buildCFG } from "../core/cfg.js";
import type { IRFunction } from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

/**
 * Cleans up the Control Flow Graph:
 * 1. Collapses `cbr %c, L, L` to `br L` and constant `cbr` to `br`.
 * 2. Removes unreachable basic blocks and updates phi predecessors.
 * 3. Merges block B into predecessor A when A unconditionally branches to B
 *    and B has A as its sole predecessor.
 */
export const cfgSimplifyPass: OptimizationPass = {
  id: "cfg-simplify",
  name: "CFG Simplification",
  description: "Folds trivial conditional branches, prunes unreachable blocks, and merges linear basic-block chains.",
  run(fn: IRFunction): PassStats {
    let transformations = 0;
    const notes: string[] = [];

    // 1. Fold constant / same-target conditional branches.
    for (const b of fn.blocks) {
      const last = b.instructions[b.instructions.length - 1];
      if (last && last.op === "cbr") {
        if (last.thenTarget === last.elseTarget) {
          b.instructions[b.instructions.length - 1] = {
            id: last.id,
            op: "br",
            target: last.thenTarget,
          };
          transformations++;
          if (notes.length < 10) notes.push(`collapsed same-target cbr in ${b.label}`);
        } else if (last.cond.kind === "const") {
          const target = last.cond.value !== 0 ? last.thenTarget : last.elseTarget;
          b.instructions[b.instructions.length - 1] = {
            id: last.id,
            op: "br",
            target,
          };
          transformations++;
          if (notes.length < 10) notes.push(`folded constant cbr in ${b.label} -> ${target}`);
        }
      }
    }

    // 2. Remove unreachable blocks and trim phi edges.
    let cfg = buildCFG(fn);
    const beforeCount = fn.blocks.length;
    fn.blocks = fn.blocks.filter((b) => cfg.reachable.has(b.label));
    if (fn.blocks.length < beforeCount) {
      const dropped = beforeCount - fn.blocks.length;
      transformations += dropped;
      if (notes.length < 10) notes.push(`pruned ${dropped} unreachable block(s)`);
      for (const b of fn.blocks) {
        for (const inst of b.instructions) {
          if (inst.op !== "phi") break;
          inst.args = inst.args.filter((a) => cfg.reachable.has(a.block));
        }
      }
    }

    // 3. Merge single-predecessor linear chains (A -> B where preds(B)={A} and succs(A)={B}).
    let merged = true;
    while (merged) {
      merged = false;
      cfg = buildCFG(fn);
      for (const b of fn.blocks) {
        if (b.label === cfg.entry) continue;
        const preds = cfg.preds.get(b.label) ?? [];
        if (preds.length !== 1) continue;
        const predLabel = preds[0];
        if (predLabel === b.label) continue;
        const pred = cfg.blockMap.get(predLabel)!;
        const last = pred.instructions[pred.instructions.length - 1];
        if (!last || last.op !== "br" || last.target !== b.label) continue;

        // Safe to merge B into pred.
        // Convert any single-arg phis in B to copies.
        const body = b.instructions.map((inst) => {
          if (inst.op === "phi" && inst.args.length === 1) {
            return { id: inst.id, op: "copy" as const, dest: inst.dest, src: inst.args[0].value };
          }
          return inst;
        });

        pred.instructions.pop(); // remove `br b.label`
        pred.instructions.push(...body);

        // Update any phi nodes in successors that referenced B to reference predLabel.
        for (const succLabel of cfg.succs.get(b.label) ?? []) {
          const succ = cfg.blockMap.get(succLabel);
          if (!succ) continue;
          for (const inst of succ.instructions) {
            if (inst.op !== "phi") break;
            for (const arg of inst.args) {
              if (arg.block === b.label) arg.block = predLabel;
            }
          }
        }

        fn.blocks = fn.blocks.filter((x) => x.label !== b.label);
        transformations++;
        if (notes.length < 10) notes.push(`merged ${b.label} into ${predLabel}`);
        merged = true;
        break;
      }
    }

    return { changed: transformations > 0, transformations, notes };
  },
};
