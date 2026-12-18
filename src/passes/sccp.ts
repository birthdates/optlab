import { buildCFG } from "../core/cfg.js";
import {
  cnst,
  evalBinary,
  evalUnary,
  getInstDest,
  getInstUseRegs,
  replaceInstUses,
  type IRFunction,
  type Instruction,
  type Operand,
} from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

type LatticeValue =
  | { kind: "top" }
  | { kind: "const"; value: number }
  | { kind: "bottom" };

const TOP: LatticeValue = { kind: "top" };
const BOTTOM: LatticeValue = { kind: "bottom" };

function meet(a: LatticeValue, b: LatticeValue): LatticeValue {
  if (a.kind === "top") return b;
  if (b.kind === "top") return a;
  if (a.kind === "bottom" || b.kind === "bottom") return BOTTOM;
  return a.value === b.value ? a : BOTTOM;
}

function sameLattice(a: LatticeValue, b: LatticeValue): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "const" && b.kind === "const") return a.value === b.value;
  return true;
}

/**
 * Sparse Conditional Constant Propagation (Wegman & Zadeck, 1991).
 * Simultaneously discovers constant values and unreachable CFG edges.
 */
export const sccpPass: OptimizationPass = {
  id: "sccp",
  name: "Sparse Conditional Constant Propagation",
  description: "Wegman-Zadeck lattice propagation over CFG + SSA worklists. Folds constants and eliminates unreachable branches.",
  run(fn: IRFunction): PassStats {
    if (!fn.isSSA) {
      return { changed: false, transformations: 0, notes: ["skipped (requires SSA)"] };
    }
    const cfg = buildCFG(fn);
    if (!cfg.entry) return { changed: false, transformations: 0, notes: [] };

    const lattice = new Map<string, LatticeValue>();
    for (const p of fn.params) lattice.set(p, BOTTOM);

    // Map register -> instructions using it.
    const users = new Map<string, { block: string; inst: Instruction }[]>();
    for (const label of cfg.rpo) {
      const b = cfg.blockMap.get(label)!;
      for (const inst of b.instructions) {
        for (const r of getInstUseRegs(inst)) {
          let list = users.get(r);
          if (!list) {
            list = [];
            users.set(r, list);
          }
          list.push({ block: label, inst });
        }
      }
    }

    const valOf = (op: Operand): LatticeValue => {
      if (op.kind === "const") return { kind: "const", value: op.value };
      return lattice.get(op.name) ?? TOP;
    };

    const execBlocks = new Set<string>();
    const execEdges = new Set<string>();
    const edgeKey = (from: string, to: string): string => `${from}->${to}`;

    const cfgWorklist: { from: string | null; to: string }[] = [{ from: null, to: cfg.entry }];
    const ssaWorklist: { block: string; inst: Instruction }[] = [];

    const enqueueEdge = (from: string, to: string): void => {
      const k = edgeKey(from, to);
      if (!execEdges.has(k)) {
        execEdges.add(k);
        cfgWorklist.push({ from, to });
      }
    };

    const updateValue = (name: string, next: LatticeValue): void => {
      const prev = lattice.get(name) ?? TOP;
      const merged = meet(prev, next);
      if (!sameLattice(prev, merged)) {
        lattice.set(name, merged);
        for (const u of users.get(name) ?? []) {
          if (execBlocks.has(u.block)) {
            ssaWorklist.push(u);
          }
        }
      }
    };

    const visitPhi = (blockLabel: string, inst: Instruction): void => {
      if (inst.op !== "phi") return;
      let acc: LatticeValue = TOP;
      for (const arg of inst.args) {
        if (execEdges.has(edgeKey(arg.block, blockLabel))) {
          acc = meet(acc, valOf(arg.value));
        }
      }
      updateValue(inst.dest, acc);
    };

    const visitInst = (blockLabel: string, inst: Instruction): void => {
      switch (inst.op) {
        case "phi":
          visitPhi(blockLabel, inst);
          break;
        case "copy":
          updateValue(inst.dest, valOf(inst.src));
          break;
        case "unary": {
          const v = valOf(inst.operand);
          if (v.kind === "const") {
            updateValue(inst.dest, { kind: "const", value: evalUnary(inst.unaryop, v.value) });
          } else if (v.kind === "bottom") {
            updateValue(inst.dest, BOTTOM);
          }
          break;
        }
        case "bin": {
          const l = valOf(inst.left);
          const r = valOf(inst.right);
          if (l.kind === "const" && r.kind === "const") {
            const res = evalBinary(inst.binop, l.value, r.value);
            updateValue(inst.dest, res !== undefined ? { kind: "const", value: res } : BOTTOM);
          } else if (l.kind === "bottom" || r.kind === "bottom") {
            updateValue(inst.dest, BOTTOM);
          }
          break;
        }
        case "call":
          if (inst.dest) updateValue(inst.dest, BOTTOM);
          break;
        case "br":
          enqueueEdge(blockLabel, inst.target);
          break;
        case "cbr": {
          const c = valOf(inst.cond);
          if (c.kind === "const") {
            enqueueEdge(blockLabel, c.value !== 0 ? inst.thenTarget : inst.elseTarget);
          } else if (c.kind === "bottom") {
            enqueueEdge(blockLabel, inst.thenTarget);
            enqueueEdge(blockLabel, inst.elseTarget);
          }
          break;
        }
        case "ret":
          break;
      }
    };

    while (cfgWorklist.length > 0 || ssaWorklist.length > 0) {
      while (cfgWorklist.length > 0) {
        const { to } = cfgWorklist.pop()!;
        const block = cfg.blockMap.get(to);
        if (!block) continue;
        const firstVisit = !execBlocks.has(to);
        execBlocks.add(to);
        for (const inst of block.instructions) {
          if (inst.op === "phi") {
            visitPhi(to, inst);
          } else if (firstVisit) {
            visitInst(to, inst);
          }
        }
      }
      while (ssaWorklist.length > 0) {
        const { block, inst } = ssaWorklist.pop()!;
        if (execBlocks.has(block)) {
          visitInst(block, inst);
        }
      }
    }

    let transformations = 0;
    const notes: string[] = [];

    // Replace constant registers and fold conditional branches.
    for (const b of fn.blocks) {
      if (!execBlocks.has(b.label)) continue;
      for (let i = 0; i < b.instructions.length; i++) {
        const inst = b.instructions[i];

        // Substitute uses of known constants.
        const didSub = replaceInstUses(inst, (op) => {
          if (op.kind === "reg") {
            const v = lattice.get(op.name);
            if (v && v.kind === "const") {
              return cnst(v.value);
            }
          }
          return op;
        });
        if (didSub) transformations++;

        // Turn constant-producing instructions into copy const.
        const dest = getInstDest(inst);
        if (dest && inst.op !== "call") {
          const v = lattice.get(dest);
          if (v && v.kind === "const" && !(inst.op === "copy" && inst.src.kind === "const" && inst.src.value === v.value)) {
            b.instructions[i] = { id: inst.id, op: "copy", dest, src: cnst(v.value) };
            transformations++;
            if (notes.length < 10) notes.push(`%${dest} = ${v.value}`);
          }
        }

        // Fold constant conditional branches.
        if (inst.op === "cbr" && inst.cond.kind === "const") {
          const target = inst.cond.value !== 0 ? inst.thenTarget : inst.elseTarget;
          b.instructions[i] = { id: inst.id, op: "br", target };
          transformations++;
          if (notes.length < 10) notes.push(`folded branch in ${b.label} -> ${target}`);
        }
      }
    }

    // Prune unreachable blocks and update phi arguments in surviving blocks.
    const surviving = new Set(fn.blocks.filter((b) => execBlocks.has(b.label)).map((b) => b.label));
    const dropped = fn.blocks.length - surviving.size;
    if (dropped > 0) {
      fn.blocks = fn.blocks.filter((b) => surviving.has(b.label));
      for (const b of fn.blocks) {
        for (const inst of b.instructions) {
          if (inst.op !== "phi") break;
          inst.args = inst.args.filter((a) => surviving.has(a.block));
        }
      }
      transformations += dropped;
      if (notes.length < 10) notes.push(`removed ${dropped} unreachable block(s)`);
    }

    return { changed: transformations > 0, transformations, notes };
  },
};
