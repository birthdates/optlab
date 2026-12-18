import { buildCFG, computeLiveness } from "./cfg.js";
import { getInstDest, getInstUseRegs, type IRFunction } from "./ir.js";

export interface InterferenceGraph {
  nodes: string[];
  edges: [string, string][];
  adj: Record<string, string[]>;
}

export interface RegAllocResult {
  function: string;
  numRegisters: number;
  coloring: Record<string, number>;
  spilled: string[];
  colorOrder: string[];
  interference: InterferenceGraph;
  maxCliqueEstimate: number;
  registerPressure: number;
}

/**
 * Builds the interference graph from backward liveness analysis on a function
 * and runs Chaitin-Briggs simplify/spill/select K-coloring.
 */
export function allocateRegisters(fn: IRFunction, k = 4): RegAllocResult {
  const numRegs = Math.max(1, k | 0);
  const cfg = buildCFG(fn);
  const liveness = computeLiveness(fn, cfg);

  const nodeSet = new Set<string>();
  const adjSet = new Map<string, Set<string>>();

  const ensureNode = (name: string): void => {
    if (!nodeSet.has(name)) {
      nodeSet.add(name);
      adjSet.set(name, new Set());
    }
  };

  const addEdge = (a: string, b: string): void => {
    if (a === b) return;
    ensureNode(a);
    ensureNode(b);
    adjSet.get(a)!.add(b);
    adjSet.get(b)!.add(a);
  };

  // All parameters interfere with each other at entry.
  for (const p of fn.params) ensureNode(p);
  for (let i = 0; i < fn.params.length; i++) {
    for (let j = i + 1; j < fn.params.length; j++) {
      addEdge(fn.params[i], fn.params[j]);
    }
  }

  let maxLive = fn.params.length;

  // Walk each block backwards updating live set and adding interference edges.
  for (const label of cfg.rpo) {
    const block = cfg.blockMap.get(label)!;
    const live = new Set<string>(liveness.liveOut.get(label) ?? []);
    if (live.size > maxLive) maxLive = live.size;

    const phiDests: string[] = [];

    for (let i = block.instructions.length - 1; i >= 0; i--) {
      const inst = block.instructions[i];
      if (inst.op === "phi") {
        ensureNode(inst.dest);
        phiDests.push(inst.dest);
        for (const v of live) {
          addEdge(inst.dest, v);
        }
        live.delete(inst.dest);
        continue;
      }

      const dest = getInstDest(inst);
      if (dest) {
        ensureNode(dest);
        // Copy coalescing hint: don't interfere dest with src if copy.
        const copySrc = inst.op === "copy" && inst.src.kind === "reg" ? inst.src.name : undefined;
        for (const v of live) {
          if (v !== copySrc) {
            addEdge(dest, v);
          }
        }
        live.delete(dest);
      }

      for (const u of getInstUseRegs(inst)) {
        ensureNode(u);
        live.add(u);
      }

      if (live.size > maxLive) maxLive = live.size;
    }

    // All phi destinations in the same block execute in parallel, so they interfere.
    for (let i = 0; i < phiDests.length; i++) {
      for (let j = i + 1; j < phiDests.length; j++) {
        addEdge(phiDests[i], phiDests[j]);
      }
    }
  }

  const nodes = [...nodeSet].sort();
  const edges: [string, string][] = [];
  const adj: Record<string, string[]> = {};
  for (const u of nodes) {
    const neighbors = [...adjSet.get(u)!].sort();
    adj[u] = neighbors;
    for (const v of neighbors) {
      if (u < v) edges.push([u, v]);
    }
  }

  // Chaitin-Briggs simplify + optimistic spill selection.
  const remaining = new Set(nodes);
  const stack: string[] = [];

  const degreeOf = (u: string): number => {
    let d = 0;
    for (const v of adjSet.get(u)!) {
      if (remaining.has(v)) d++;
    }
    return d;
  };

  while (remaining.size > 0) {
    let chosen: string | undefined;
    for (const u of remaining) {
      if (degreeOf(u) < numRegs) {
        chosen = u;
        break;
      }
    }
    if (!chosen) {
      // Potential spill: pick highest-degree node.
      let bestDeg = -1;
      for (const u of remaining) {
        const d = degreeOf(u);
        if (d > bestDeg) {
          bestDeg = d;
          chosen = u;
        }
      }
    }
    remaining.delete(chosen!);
    stack.push(chosen!);
  }

  const coloring: Record<string, number> = {};
  const spilled: string[] = [];
  const colorOrder: string[] = [];

  while (stack.length > 0) {
    const u = stack.pop()!;
    colorOrder.push(u);
    const usedColors = new Set<number>();
    for (const v of adjSet.get(u)!) {
      if (v in coloring) usedColors.add(coloring[v]);
    }
    let assigned: number | undefined;
    for (let c = 0; c < numRegs; c++) {
      if (!usedColors.has(c)) {
        assigned = c;
        break;
      }
    }
    if (assigned !== undefined) {
      coloring[u] = assigned;
    } else {
      spilled.push(u);
    }
  }

  let maxDeg = 0;
  for (const u of nodes) {
    if (adj[u].length > maxDeg) maxDeg = adj[u].length;
  }

  return {
    function: fn.name,
    numRegisters: numRegs,
    coloring,
    spilled,
    colorOrder,
    interference: { nodes, edges, adj },
    maxCliqueEstimate: maxDeg + (nodes.length > 0 ? 1 : 0),
    registerPressure: maxLive,
  };
}
