import { buildCFG } from "./cfg.js";
import {
  getInstDest,
  reg,
  replaceInstUses,
  type IRFunction,
  type IRModule,
  type Instruction,
} from "./ir.js";

/**
 * Converts an IRFunction into pruned/minimal Static Single Assignment (SSA) form
 * using Cytron et al. (1991) dominance-frontier phi placement and DFS renaming.
 */
export function constructSSA(fn: IRFunction): IRFunction {
  if (fn.isSSA) return fn;

  // Drop unreachable blocks first so phi nodes only reference reachable predecessors.
  const cfg0 = buildCFG(fn);
  fn.blocks = fn.blocks.filter((b) => cfg0.reachable.has(b.label));
  const cfg = buildCFG(fn);

  // Collect all variables and their definition blocks.
  const defBlocks = new Map<string, Set<string>>();
  const allVars = new Set<string>();
  const paramSet = new Set(fn.params);

  for (const p of fn.params) {
    allVars.add(p);
    defBlocks.set(p, new Set([cfg.entry]));
  }

  for (const label of cfg.rpo) {
    const block = cfg.blockMap.get(label)!;
    for (const inst of block.instructions) {
      const dest = getInstDest(inst);
      if (dest) {
        allVars.add(dest);
        let s = defBlocks.get(dest);
        if (!s) {
          s = new Set();
          defBlocks.set(dest, s);
        }
        s.add(label);
      }
    }
  }

  // Track phi nodes inserted per block -> original variable name.
  const phiOrigin = new Map<Instruction, string>();

  // Step 1: Iterated dominance frontier phi insertion.
  for (const v of allVars) {
    const defs = defBlocks.get(v);
    if (!defs) continue;
    const worklist = [...defs];
    const hasPhi = new Set<string>();
    const inWorklist = new Set<string>(worklist);

    while (worklist.length > 0) {
      const b = worklist.pop()!;
      for (const y of cfg.df.get(b) ?? []) {
        if (!hasPhi.has(y)) {
          hasPhi.add(y);
          const block = cfg.blockMap.get(y)!;
          const preds = (cfg.preds.get(y) ?? []).filter((p) => cfg.reachable.has(p));
          const phi: Instruction = {
            id: fn.nextInstId++,
            op: "phi",
            dest: v,
            args: preds.map((p) => ({ block: p, value: reg(v) })),
          };
          block.instructions.unshift(phi);
          phiOrigin.set(phi, v);
          if (!inWorklist.has(y)) {
            inWorklist.add(y);
            worklist.push(y);
          }
        }
      }
    }
  }

  // Step 2: Variable renaming over the dominator tree.
  const counters = new Map<string, number>();
  const stacks = new Map<string, string[]>();

  for (const v of allVars) {
    counters.set(v, 0);
    stacks.set(v, []);
  }

  const freshName = (v: string): string => {
    const idx = counters.get(v) ?? 0;
    counters.set(v, idx + 1);
    const name = `${v}.${idx}`;
    stacks.get(v)!.push(name);
    return name;
  };

  const currentName = (v: string): string | undefined => {
    const st = stacks.get(v);
    if (!st || st.length === 0) return undefined;
    return st[st.length - 1];
  };

  // Seed parameters as version 0.
  for (let i = 0; i < fn.params.length; i++) {
    const p = fn.params[i];
    fn.params[i] = freshName(p);
  }

  const renameBlock = (label: string): void => {
    const block = cfg.blockMap.get(label)!;
    const pushed: string[] = [];

    for (const inst of block.instructions) {
      if (inst.op !== "phi") {
        replaceInstUses(inst, (op) => {
          if (op.kind === "reg") {
            const mapped = currentName(op.name);
            if (mapped) return reg(mapped);
          }
          return op;
        });
      }

      const dest = getInstDest(inst);
      if (dest) {
        const orig = inst.op === "phi" ? phiOrigin.get(inst) ?? dest : dest;
        if (inst.op === "phi") {
          inst.dest = freshName(orig);
          pushed.push(orig);
        } else if (
          inst.op === "copy" ||
          inst.op === "bin" ||
          inst.op === "unary" ||
          inst.op === "call"
        ) {
          inst.dest = freshName(dest);
          pushed.push(dest);
        }
      }
    }

    // Fill phi arguments in CFG successors.
    for (const succ of cfg.succs.get(label) ?? []) {
      const succBlock = cfg.blockMap.get(succ);
      if (!succBlock) continue;
      for (const inst of succBlock.instructions) {
        if (inst.op !== "phi") break;
        const orig = phiOrigin.get(inst);
        if (!orig) continue;
        for (const arg of inst.args) {
          if (arg.block === label) {
            const cur = currentName(orig);
            if (cur) {
              arg.value = reg(cur);
            } else if (!paramSet.has(orig)) {
              // Undefined along this path -> default 0 to stay well-formed.
              arg.value = { kind: "const", value: 0 };
            }
          }
        }
      }
    }

    // Recurse into dominator tree children.
    for (const child of cfg.domChildren.get(label) ?? []) {
      renameBlock(child);
    }

    // Pop stack entries defined in this block.
    for (let i = pushed.length - 1; i >= 0; i--) {
      stacks.get(pushed[i])!.pop();
    }
  };

  if (cfg.entry) {
    renameBlock(cfg.entry);
  }

  fn.isSSA = true;
  return fn;
}

export function constructModuleSSA(mod: IRModule): IRModule {
  for (const fn of mod.functions) {
    constructSSA(fn);
  }
  return mod;
}
