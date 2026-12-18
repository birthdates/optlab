import { buildCFG } from "../core/cfg.js";
import {
  getInstDest,
  getInstUseRegs,
  type BasicBlock,
  type IRFunction,
  type Instruction,
} from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

function isHoistable(inst: Instruction): boolean {
  return inst.op === "bin" || inst.op === "unary" || inst.op === "copy";
}

/**
 * Loop-Invariant Code Motion (LICM).
 * Identifies natural loops, inserts a preheader block if needed, and hoists
 * pure instructions whose operands are defined outside the loop or are
 * themselves loop-invariant.
 */
export const licmPass: OptimizationPass = {
  id: "licm",
  name: "Loop-Invariant Code Motion (LICM)",
  description: "Detects natural loops, inserts a preheader block, and hoists pure loop-invariant computations out of the loop body.",
  run(fn: IRFunction): PassStats {
    if (!fn.isSSA) {
      return { changed: false, transformations: 0, notes: ["skipped (requires SSA)"] };
    }
    const cfg = buildCFG(fn);
    if (cfg.loops.length === 0) {
      return { changed: false, transformations: 0, notes: [] };
    }

    let hoistedTotal = 0;
    const notes: string[] = [];

    // Sort smallest/innermost loops first.
    const loops = [...cfg.loops].sort((a, b) => a.blocks.size - b.blocks.size);

    for (const loop of loops) {
      const outsidePreds = (cfg.preds.get(loop.header) ?? []).filter(
        (p) => cfg.reachable.has(p) && !loop.blocks.has(p),
      );
      if (outsidePreds.length === 0) continue;

      // Compute all registers defined inside the loop.
      const definedInLoop = new Set<string>();
      for (const lbl of loop.blocks) {
        const b = cfg.blockMap.get(lbl);
        if (!b) continue;
        for (const inst of b.instructions) {
          const d = getInstDest(inst);
          if (d) definedInLoop.add(d);
        }
      }

      // Iteratively find loop-invariant instructions.
      const invariantSet = new Set<string>();
      const invariantInsts: { block: BasicBlock; inst: Instruction }[] = [];

      let changed = true;
      while (changed) {
        changed = false;
        for (const lbl of loop.blocks) {
          const b = cfg.blockMap.get(lbl);
          if (!b) continue;
          for (const inst of b.instructions) {
            if (!isHoistable(inst)) continue;
            const dest = getInstDest(inst);
            if (!dest || invariantSet.has(dest)) continue;
            // Avoid hoisting dividing ops which could trap if loop executes 0 times.
            if (inst.op === "bin" && (inst.binop === "div" || inst.binop === "rem")) {
              if (inst.right.kind !== "const" || inst.right.value === 0) continue;
            }
            const uses = getInstUseRegs(inst);
            const allInvariant = uses.every(
              (u) => !definedInLoop.has(u) || invariantSet.has(u),
            );
            if (allInvariant) {
              invariantSet.add(dest);
              invariantInsts.push({ block: b, inst });
              changed = true;
            }
          }
        }
      }

      if (invariantInsts.length === 0) continue;

      // Reuse single outside predecessor if it ends with unconditional br to header.
      let preheader: BasicBlock | undefined;
      if (outsidePreds.length === 1) {
        const cand = cfg.blockMap.get(outsidePreds[0]);
        const last = cand?.instructions[cand.instructions.length - 1];
        if (cand && last && last.op === "br" && last.target === loop.header) {
          preheader = cand;
        }
      }

      if (!preheader) {
        // Synthesize a dedicated preheader block before loop.header.
        const label = `loop.preheader.${fn.nextBlockId++}`;
        preheader = {
          label,
          instructions: [{ id: fn.nextInstId++, op: "br", target: loop.header }],
        };
        const headerIdx = fn.blocks.findIndex((b) => b.label === loop.header);
        fn.blocks.splice(headerIdx >= 0 ? headerIdx : fn.blocks.length, 0, preheader);

        const outsideSet = new Set(outsidePreds);
        // Redirect outside predecessors to preheader.
        for (const predLabel of outsidePreds) {
          const pred = cfg.blockMap.get(predLabel)!;
          const last = pred.instructions[pred.instructions.length - 1];
          if (last.op === "br" && last.target === loop.header) {
            last.target = label;
          } else if (last.op === "cbr") {
            if (last.thenTarget === loop.header) last.thenTarget = label;
            if (last.elseTarget === loop.header) last.elseTarget = label;
          }
        }

        // Update header phi nodes to reference preheader instead of redirected preds.
        const headerBlock = cfg.blockMap.get(loop.header)!;
        for (const inst of headerBlock.instructions) {
          if (inst.op !== "phi") break;
          const outsideArgs = inst.args.filter((a) => outsideSet.has(a.block));
          if (outsideArgs.length === 1) {
            outsideArgs[0].block = label;
          } else if (outsideArgs.length > 1) {
            // Multiple outside edges into phi -> create a merging phi in preheader.
            const mergedDest = `licm_phi.${fn.nextTempId++}`;
            preheader.instructions.unshift({
              id: fn.nextInstId++,
              op: "phi",
              dest: mergedDest,
              args: outsideArgs.map((a) => ({ block: a.block, value: a.value })),
            });
            inst.args = inst.args.filter((a) => !outsideSet.has(a.block));
            inst.args.push({ block: label, value: { kind: "reg", name: mergedDest } });
          }
        }
      }

      // Move invariant instructions right before preheader terminator.
      const toRemove = new Set(invariantInsts.map((x) => x.inst));
      for (const { block } of invariantInsts) {
        block.instructions = block.instructions.filter((i) => !toRemove.has(i));
      }
      const insertAt = Math.max(0, preheader.instructions.length - 1);
      preheader.instructions.splice(insertAt, 0, ...invariantInsts.map((x) => x.inst));

      hoistedTotal += invariantInsts.length;
      if (notes.length < 10) {
        notes.push(`hoisted ${invariantInsts.length} inst(s) into ${preheader.label} (from loop @ ${loop.header})`);
      }

      // Rebuild CFG? Break after hoisting one loop per iteration for safety.
      break;
    }

    return { changed: hoistedTotal > 0, transformations: hoistedTotal, notes };
  },
};
