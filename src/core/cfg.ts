import {
  getInstDest,
  getInstUseRegs,
  getSuccessors,
  type BasicBlock,
  type IRFunction,
} from "./ir.js";

export interface NaturalLoop {
  header: string;
  backEdgeSources: string[];
  blocks: Set<string>;
}

export interface CFGInfo {
  entry: string;
  blockMap: Map<string, BasicBlock>;
  preds: Map<string, string[]>;
  succs: Map<string, string[]>;
  reachable: Set<string>;
  rpo: string[];
  /** Immediate dominator for each reachable block (entry maps to null). */
  idom: Map<string, string | null>;
  /** Children in dominator tree. */
  domChildren: Map<string, string[]>;
  /** Dominance frontier for each reachable block. */
  df: Map<string, Set<string>>;
  /** Natural loops discovered via back-edges. */
  loops: NaturalLoop[];
}

export function buildCFG(fn: IRFunction): CFGInfo {
  const blockMap = new Map<string, BasicBlock>();
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();

  for (const b of fn.blocks) {
    blockMap.set(b.label, b);
    preds.set(b.label, []);
    succs.set(b.label, []);
  }

  for (const b of fn.blocks) {
    const ss = getSuccessors(b).filter((s) => blockMap.has(s));
    succs.set(b.label, ss);
    for (const s of ss) {
      preds.get(s)!.push(b.label);
    }
  }

  const entry = fn.blocks[0]?.label ?? "";

  // Compute DFS post-order from entry to get reachable set and RPO.
  const reachable = new Set<string>();
  const postOrder: string[] = [];
  const visit = (label: string): void => {
    if (reachable.has(label)) return;
    reachable.add(label);
    for (const s of succs.get(label) ?? []) {
      visit(s);
    }
    postOrder.push(label);
  };
  if (entry) visit(entry);
  const rpo = [...postOrder].reverse();

  // Cooper-Harvey-Kennedy iterative dominator algorithm.
  const rpoIndex = new Map<string, number>();
  rpo.forEach((lbl, idx) => rpoIndex.set(lbl, idx));

  const idom = new Map<string, string | null>();
  if (entry) idom.set(entry, null);

  const intersect = (b1: string, b2: string): string => {
    let finger1 = b1;
    let finger2 = b2;
    while (finger1 !== finger2) {
      while ((rpoIndex.get(finger1) ?? 0) > (rpoIndex.get(finger2) ?? 0)) {
        const next = idom.get(finger1);
        if (!next) return entry;
        finger1 = next;
      }
      while ((rpoIndex.get(finger2) ?? 0) > (rpoIndex.get(finger1) ?? 0)) {
        const next = idom.get(finger2);
        if (!next) return entry;
        finger2 = next;
      }
    }
    return finger1;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (const b of rpo) {
      if (b === entry) continue;
      const reachablePreds = (preds.get(b) ?? []).filter((p) => idom.has(p));
      if (reachablePreds.length === 0) continue;
      let newIdom = reachablePreds[0];
      for (let i = 1; i < reachablePreds.length; i++) {
        newIdom = intersect(reachablePreds[i], newIdom);
      }
      if (idom.get(b) !== newIdom) {
        idom.set(b, newIdom);
        changed = true;
      }
    }
  }

  // Dominator tree children.
  const domChildren = new Map<string, string[]>();
  for (const b of rpo) domChildren.set(b, []);
  for (const b of rpo) {
    const parent = idom.get(b);
    if (parent !== null && parent !== undefined) {
      domChildren.get(parent)!.push(b);
    }
  }

  // Dominance frontiers (Cytron / Cooper-Harvey-Kennedy).
  const df = new Map<string, Set<string>>();
  for (const b of rpo) df.set(b, new Set());
  for (const b of rpo) {
    const rPreds = (preds.get(b) ?? []).filter((p) => reachable.has(p));
    if (rPreds.length >= 2) {
      const stop = idom.get(b);
      for (const p of rPreds) {
        let runner: string | null | undefined = p;
        while (runner && runner !== stop) {
          df.get(runner)!.add(b);
          runner = idom.get(runner);
        }
      }
    }
  }

  // Natural loops from back-edges (tail -> header where header dominates tail).
  const dominates = (a: string, b: string): boolean => {
    let cur: string | null | undefined = b;
    while (cur !== null && cur !== undefined) {
      if (cur === a) return true;
      cur = idom.get(cur);
    }
    return false;
  };

  const loopMap = new Map<string, NaturalLoop>();
  for (const tail of rpo) {
    for (const head of succs.get(tail) ?? []) {
      if (reachable.has(head) && dominates(head, tail)) {
        let loop = loopMap.get(head);
        if (!loop) {
          loop = { header: head, backEdgeSources: [], blocks: new Set([head]) };
          loopMap.set(head, loop);
        }
        loop.backEdgeSources.push(tail);
        if (tail !== head) {
          const stack = [tail];
          while (stack.length > 0) {
            const node = stack.pop()!;
            if (loop.blocks.has(node)) continue;
            loop.blocks.add(node);
            for (const p of preds.get(node) ?? []) {
              if (reachable.has(p) && !loop.blocks.has(p)) {
                stack.push(p);
              }
            }
          }
        }
      }
    }
  }

  return {
    entry,
    blockMap,
    preds,
    succs,
    reachable,
    rpo,
    idom,
    domChildren,
    df,
    loops: [...loopMap.values()],
  };
}

export function dominates(cfg: CFGInfo, a: string, b: string): boolean {
  if (!cfg.reachable.has(a) || !cfg.reachable.has(b)) return false;
  let cur: string | null | undefined = b;
  while (cur !== null && cur !== undefined) {
    if (cur === a) return true;
    cur = cfg.idom.get(cur);
  }
  return false;
}

export interface LivenessInfo {
  liveIn: Map<string, Set<string>>;
  liveOut: Map<string, Set<string>>;
}

/**
 * Standard backward dataflow liveness analysis supporting phi nodes accurately:
 * a phi argument [pred: %v] is live-out of `pred`, NOT live-in of the phi block.
 */
export function computeLiveness(fn: IRFunction, cfg: CFGInfo): LivenessInfo {
  const liveIn = new Map<string, Set<string>>();
  const liveOut = new Map<string, Set<string>>();
  const useSets = new Map<string, Set<string>>();
  const defSets = new Map<string, Set<string>>();

  for (const label of cfg.rpo) {
    liveIn.set(label, new Set());
    liveOut.set(label, new Set());
    const use = new Set<string>();
    const def = new Set<string>();
    const block = cfg.blockMap.get(label)!;
    for (const inst of block.instructions) {
      if (inst.op === "phi") {
        def.add(inst.dest);
        continue;
      }
      for (const r of getInstUseRegs(inst)) {
        if (!def.has(r)) use.add(r);
      }
      const d = getInstDest(inst);
      if (d) def.add(d);
    }
    useSets.set(label, use);
    defSets.set(label, def);
  }

  // Collect phi uses per predecessor block.
  const phiUsesByPred = new Map<string, Map<string, Set<string>>>();
  for (const label of cfg.rpo) {
    const block = cfg.blockMap.get(label)!;
    for (const inst of block.instructions) {
      if (inst.op !== "phi") break;
      for (const arg of inst.args) {
        if (arg.value.kind === "reg") {
          let m = phiUsesByPred.get(arg.block);
          if (!m) {
            m = new Map();
            phiUsesByPred.set(arg.block, m);
          }
          let s = m.get(label);
          if (!s) {
            s = new Set();
            m.set(label, s);
          }
          s.add(arg.value.name);
        }
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = cfg.rpo.length - 1; i >= 0; i--) {
      const b = cfg.rpo[i];
      const out = new Set<string>();
      for (const s of cfg.succs.get(b) ?? []) {
        if (!cfg.reachable.has(s)) continue;
        for (const v of liveIn.get(s)!) out.add(v);
        const phiFromB = phiUsesByPred.get(b)?.get(s);
        if (phiFromB) {
          for (const v of phiFromB) out.add(v);
        }
      }

      const inn = new Set<string>(useSets.get(b)!);
      const def = defSets.get(b)!;
      for (const v of out) {
        if (!def.has(v)) inn.add(v);
      }

      const prevOut = liveOut.get(b)!;
      const prevIn = liveIn.get(b)!;
      if (out.size !== prevOut.size || inn.size !== prevIn.size) {
        changed = true;
        liveOut.set(b, out);
        liveIn.set(b, inn);
      }
    }
  }

  return { liveIn, liveOut };
}
