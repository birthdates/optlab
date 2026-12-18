import { buildCFG } from "../core/cfg.js";
import {
  reg,
  replaceInstUses,
  type IRBinOp,
  type IRFunction,
  type Instruction,
  type Operand,
} from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

const COMMUTATIVE = new Set<IRBinOp>(["add", "mul", "and", "or", "xor", "eq", "ne"]);

function opKey(op: Operand): string {
  return op.kind === "reg" ? `%${op.name}` : `#${op.value}`;
}

function exprKey(inst: Instruction): string | undefined {
  if (inst.op === "bin") {
    let l = opKey(inst.left);
    let r = opKey(inst.right);
    if (COMMUTATIVE.has(inst.binop) && r < l) {
      const tmp = l;
      l = r;
      r = tmp;
    }
    return `bin:${inst.binop}:${l}:${r}`;
  }
  if (inst.op === "unary") {
    return `unary:${inst.unaryop}:${opKey(inst.operand)}`;
  }
  return undefined;
}

/**
 * Dominator-Tree Global Value Numbering / Common Subexpression Elimination.
 * Traverses the dominator tree with a scoped hash table, replacing redundant
 * pure computations with copies of the dominating definition.
 */
export const gvnPass: OptimizationPass = {
  id: "gvn",
  name: "Global Value Numbering (GVN/CSE)",
  description: "Scoped dominator-tree value numbering that eliminates redundant pure expressions including commutative equivalents.",
  run(fn: IRFunction): PassStats {
    if (!fn.isSSA) {
      return { changed: false, transformations: 0, notes: ["skipped (requires SSA)"] };
    }
    const cfg = buildCFG(fn);
    if (!cfg.entry) return { changed: false, transformations: 0, notes: [] };

    const replacements = new Map<string, string>();
    const scopes: Map<string, string>[] = [];
    let transformations = 0;
    const notes: string[] = [];

    const lookup = (key: string): string | undefined => {
      for (let i = scopes.length - 1; i >= 0; i--) {
        const hit = scopes[i].get(key);
        if (hit) return hit;
      }
      return undefined;
    };

    const resolveReg = (name: string): string => {
      let cur = name;
      const seen = new Set<string>();
      while (replacements.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = replacements.get(cur)!;
      }
      return cur;
    };

    const visit = (label: string): void => {
      const scope = new Map<string, string>();
      scopes.push(scope);
      const block = cfg.blockMap.get(label)!;

      for (let i = 0; i < block.instructions.length; i++) {
        const inst = block.instructions[i];

        // Canonicalize operand uses before hashing.
        replaceInstUses(inst, (op) => {
          if (op.kind === "reg") {
            const canon = resolveReg(op.name);
            if (canon !== op.name) return reg(canon);
          }
          return op;
        });

        const key = exprKey(inst);
        if (key && (inst.op === "bin" || inst.op === "unary")) {
          const existing = lookup(key);
          if (existing) {
            replacements.set(inst.dest, existing);
            block.instructions[i] = {
              id: inst.id,
              op: "copy",
              dest: inst.dest,
              src: reg(existing),
            };
            transformations++;
            if (notes.length < 10) {
              notes.push(`CSE %${inst.dest} -> %${existing} (${key})`);
            }
          } else {
            scope.set(key, inst.dest);
          }
        }
      }

      for (const child of cfg.domChildren.get(label) ?? []) {
        visit(child);
      }
      scopes.pop();
    };

    visit(cfg.entry);
    return { changed: transformations > 0, transformations, notes };
  },
};
