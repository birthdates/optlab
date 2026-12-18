import { replaceInstUses, type IRFunction, type Operand } from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

function sameOperand(a: Operand, b: Operand): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "const" && b.kind === "const") return a.value === b.value;
  if (a.kind === "reg" && b.kind === "reg") return a.name === b.name;
  return false;
}

export const copyPropPass: OptimizationPass = {
  id: "copyprop",
  name: "Copy & Trivial Phi Propagation",
  description: "Replaces uses of copy destinations and trivial phi nodes (all incoming edges identical) with their canonical operand.",
  run(fn: IRFunction): PassStats {
    if (!fn.isSSA) {
      return { changed: false, transformations: 0, notes: ["skipped (requires SSA)"] };
    }

    let transformations = 0;
    const notes: string[] = [];
    const replacements = new Map<string, Operand>();

    const resolve = (op: Operand): Operand => {
      let cur = op;
      const seen = new Set<string>();
      while (cur.kind === "reg" && replacements.has(cur.name) && !seen.has(cur.name)) {
        seen.add(cur.name);
        cur = replacements.get(cur.name)!;
      }
      return cur;
    };

    let iterating = true;
    while (iterating) {
      iterating = false;

      // Identify copies and trivial phis.
      for (const b of fn.blocks) {
        for (const inst of b.instructions) {
          if (inst.op === "copy") {
            const target = resolve(inst.src);
            if (!(target.kind === "reg" && target.name === inst.dest)) {
              const prev = replacements.get(inst.dest);
              if (!prev || !sameOperand(prev, target)) {
                replacements.set(inst.dest, target);
                iterating = true;
              }
            }
          } else if (inst.op === "phi" && inst.args.length > 0) {
            // Trivial phi: all arguments are either self or the same operand.
            let unique: Operand | undefined;
            let trivial = true;
            for (const a of inst.args) {
              const val = resolve(a.value);
              if (val.kind === "reg" && val.name === inst.dest) continue;
              if (!unique) {
                unique = val;
              } else if (!sameOperand(unique, val)) {
                trivial = false;
                break;
              }
            }
            if (trivial && unique) {
              const prev = replacements.get(inst.dest);
              if (!prev || !sameOperand(prev, unique)) {
                replacements.set(inst.dest, unique);
                iterating = true;
                if (notes.length < 10) {
                  notes.push(`trivial phi %${inst.dest} -> ${unique.kind === "reg" ? "%" + unique.name : unique.value}`);
                }
              }
            }
          }
        }
      }

      if (replacements.size > 0) {
        for (const b of fn.blocks) {
          for (const inst of b.instructions) {
            const didChange = replaceInstUses(inst, (op) => resolve(op));
            if (didChange) {
              transformations++;
              iterating = true;
            }
          }
        }
      }
    }

    // Remove copy and trivial phi instructions that are now fully replaced.
    for (const b of fn.blocks) {
      const before = b.instructions.length;
      b.instructions = b.instructions.filter((inst) => {
        if ((inst.op === "copy" || inst.op === "phi") && replacements.has(inst.dest)) {
          return false;
        }
        return true;
      });
      transformations += before - b.instructions.length;
    }

    return { changed: transformations > 0, transformations, notes };
  },
};
