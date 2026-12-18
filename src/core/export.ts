import { buildCFG } from "./cfg.js";
import { formatInstruction, type IRFunction } from "./ir.js";
import { allocateRegisters } from "./regalloc.js";

function escapeDot(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\l");
}

export function exportCFGDot(fn: IRFunction): string {
  const cfg = buildCFG(fn);
  const lines: string[] = [];
  lines.push(`digraph "${escapeDot(fn.name)}" {`);
  lines.push(`  graph [bgcolor="#0d1117", fontname="JetBrains Mono, monospace", pad="0.4"];`);
  lines.push(`  node [shape=record, style=filled, fillcolor="#161b22", color="#30363d", fontcolor="#e6edf3", fontname="JetBrains Mono, monospace", fontsize=11];`);
  lines.push(`  edge [color="#58a6ff", arrowsize=0.8];`);

  for (const b of fn.blocks) {
    const body = b.instructions.map((i) => escapeDot(formatInstruction(i))).join("\\l") + "\\l";
    const id = `"${escapeDot(b.label)}"`;
    const isEntry = b.label === cfg.entry;
    const stroke = isEntry ? "#3fb950" : cfg.loops.some((l) => l.header === b.label) ? "#d29922" : "#30363d";
    lines.push(`  ${id} [color="${stroke}", label="{${escapeDot(b.label)}:|${body}}"];`);
  }

  for (const b of fn.blocks) {
    for (const succ of cfg.succs.get(b.label) ?? []) {
      const isBack = cfg.loops.some((l) => l.header === succ && l.backEdgeSources.includes(b.label));
      const style = isBack ? `, color="#d29922", style="dashed"` : "";
      lines.push(`  "${escapeDot(b.label)}" -> "${escapeDot(succ)}" [${style.slice(2)}];`);
    }
  }

  lines.push("}");
  return lines.join("\n");
}

export function exportDomTreeDot(fn: IRFunction): string {
  const cfg = buildCFG(fn);
  const lines: string[] = [];
  lines.push(`digraph "dom_${escapeDot(fn.name)}" {`);
  lines.push(`  node [shape=box, style="rounded,filled", fillcolor="#161b22", color="#58a6ff", fontcolor="#e6edf3", fontname="JetBrains Mono, monospace"];`);
  lines.push(`  edge [color="#8b949e"];`);

  for (const b of cfg.rpo) {
    const frontier = [...(cfg.df.get(b) ?? [])].join(", ");
    const label = frontier ? `${b}\\nDF: {${frontier}}` : b;
    lines.push(`  "${escapeDot(b)}" [label="${escapeDot(label)}"];`);
  }

  for (const [child, parent] of cfg.idom.entries()) {
    if (parent !== null) {
      lines.push(`  "${escapeDot(parent)}" -> "${escapeDot(child)}";`);
    }
  }
  lines.push("}");
  return lines.join("\n");
}

export function exportInterferenceDot(fn: IRFunction, k = 4): string {
  const ra = allocateRegisters(fn, k);
  const palette = ["#58a6ff", "#3fb950", "#d29922", "#f778ba", "#a371f7", "#39c5cf", "#ffa657"];
  const lines: string[] = [];
  lines.push(`graph "ig_${escapeDot(fn.name)}" {`);
  lines.push(`  node [shape=circle, style=filled, fontcolor="#0d1117", fontname="JetBrains Mono, monospace"];`);
  for (const n of ra.interference.nodes) {
    const c = ra.coloring[n];
    const fill = c !== undefined ? palette[c % palette.length] : "#f85149";
    const lbl = c !== undefined ? `${n}\\nR${c}` : `${n}\\nSPILL`;
    lines.push(`  "${escapeDot(n)}" [fillcolor="${fill}", label="${escapeDot(lbl)}"];`);
  }
  for (const [u, v] of ra.interference.edges) {
    lines.push(`  "${escapeDot(u)}" -- "${escapeDot(v)}";`);
  }
  lines.push("}");
  return lines.join("\n");
}
