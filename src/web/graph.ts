import { buildCFG } from "../core/cfg.js";
import { formatInstruction, type IRFunction } from "../core/ir.js";
import { allocateRegisters } from "../core/regalloc.js";

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function assignLayers(nodes: string[], entry: string, succs: Map<string, string[]>): Map<string, number> {
  const layer = new Map<string, number>();
  if (!entry) return layer;
  layer.set(entry, 0);
  const queue = [entry];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curL = layer.get(cur) ?? 0;
    for (const s of succs.get(cur) ?? []) {
      if (!layer.has(s)) {
        layer.set(s, curL + 1);
        queue.push(s);
      }
    }
  }
  let maxL = Math.max(0, ...layer.values());
  for (const n of nodes) {
    if (!layer.has(n)) layer.set(n, ++maxL);
  }
  return layer;
}

export function renderCFGSVG(fn: IRFunction): string {
  const cfg = buildCFG(fn);
  const labels = fn.blocks.map((b) => b.label);
  const layerMap = assignLayers(labels, cfg.entry, cfg.succs);

  const layers = new Map<number, string[]>();
  for (const lbl of labels) {
    const l = layerMap.get(lbl) ?? 0;
    if (!layers.has(l)) layers.set(l, []);
    layers.get(l)!.push(lbl);
  }

  const nodeW = 280;
  const lineH = 16;
  const padX = 48;
  const padY = 48;
  const boxMap = new Map<string, { x: number; y: number; w: number; h: number }>();

  let maxRowWidth = 0;
  for (const group of layers.values()) {
    const rw = group.length * nodeW + (group.length - 1) * padX;
    if (rw > maxRowWidth) maxRowWidth = rw;
  }

  const sortedLayers = [...layers.keys()].sort((a, b) => a - b);
  let y = 28;
  for (const l of sortedLayers) {
    const group = layers.get(l)!;
    const rowW = group.length * nodeW + (group.length - 1) * padX;
    let x = 28 + (maxRowWidth - rowW) / 2;
    let maxH = 0;
    for (const lbl of group) {
      const b = cfg.blockMap.get(lbl)!;
      const h = 34 + b.instructions.length * lineH + 10;
      boxMap.set(lbl, { x, y, w: nodeW, h });
      if (h > maxH) maxH = h;
      x += nodeW + padX;
    }
    y += maxH + padY;
  }

  const width = Math.max(400, maxRowWidth + 56);
  const height = Math.max(240, y + 12);

  const loopHeaders = new Set(cfg.loops.map((l) => l.header));
  const isBackEdge = (from: string, to: string): boolean =>
    cfg.loops.some((l) => l.header === to && l.backEdgeSources.includes(from));

  const edges: string[] = [];
  for (const b of fn.blocks) {
    const from = boxMap.get(b.label);
    if (!from) continue;
    for (const s of cfg.succs.get(b.label) ?? []) {
      const to = boxMap.get(s);
      if (!to) continue;
      const back = isBackEdge(b.label, s);
      if (back) {
        const x1 = from.x + from.w;
        const y1 = from.y + from.h / 2;
        const x2 = to.x + to.w;
        const y2 = to.y + to.h / 2;
        const cx = Math.max(x1, x2) + 46;
        edges.push(
          `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="#d29922" stroke-width="1.8" stroke-dasharray="5 4" marker-end="url(#arrow-loop)"/>`,
        );
      } else {
        const x1 = from.x + from.w / 2;
        const y1 = from.y + from.h;
        const x2 = to.x + to.w / 2;
        const y2 = to.y;
        const midY = (y1 + y2) / 2;
        edges.push(
          `<path d="M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}" fill="none" stroke="#58a6ff" stroke-width="1.6" marker-end="url(#arrow)"/>`,
        );
      }
    }
  }

  const nodes: string[] = [];
  for (const b of fn.blocks) {
    const box = boxMap.get(b.label)!;
    const isEntry = b.label === cfg.entry;
    const isLoop = loopHeaders.has(b.label);
    const stroke = isEntry ? "#3fb950" : isLoop ? "#d29922" : "#30363d";
    const badge = isEntry ? "ENTRY" : isLoop ? "LOOP HDR" : "";

    const lines = b.instructions
      .map((inst, i) => {
        const txt = formatInstruction(inst);
        const clipped = txt.length > 38 ? txt.slice(0, 35) + "..." : txt;
        return `<text x="${box.x + 10}" y="${box.y + 44 + i * lineH}" fill="#c9d1d9" font-size="11" font-family="JetBrains Mono, ui-monospace, monospace">${esc(clipped)}</text>`;
      })
      .join("");

    nodes.push(`
      <g>
        <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="8" fill="#161b22" stroke="${stroke}" stroke-width="1.5"/>
        <rect x="${box.x}" y="${box.y}" width="${box.w}" height="26" rx="8" fill="#1f2733"/>
        <rect x="${box.x}" y="${box.y + 18}" width="${box.w}" height="8" fill="#1f2733"/>
        <text x="${box.x + 10}" y="${box.y + 17}" fill="${stroke === "#30363d" ? "#79c0ff" : stroke}" font-size="11.5" font-weight="700" font-family="JetBrains Mono, ui-monospace, monospace">${esc(b.label)}</text>
        ${badge ? `<text x="${box.x + box.w - 10}" y="${box.y + 16}" text-anchor="end" fill="${stroke}" font-size="9.5" font-weight="700" font-family="JetBrains Mono, ui-monospace, monospace">${badge}</text>` : ""}
        ${lines}
      </g>
    `);
  }

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#0d1117;border-radius:8px;">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#58a6ff"/>
        </marker>
        <marker id="arrow-loop" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#d29922"/>
        </marker>
      </defs>
      ${edges.join("")}
      ${nodes.join("")}
    </svg>
  `;
}

export function renderDomTreeSVG(fn: IRFunction): string {
  const cfg = buildCFG(fn);
  const layerMap = assignLayers(cfg.rpo, cfg.entry, cfg.domChildren);
  const layers = new Map<number, string[]>();
  for (const lbl of cfg.rpo) {
    const l = layerMap.get(lbl) ?? 0;
    if (!layers.has(l)) layers.set(l, []);
    layers.get(l)!.push(lbl);
  }

  const nodeW = 190;
  const nodeH = 56;
  const padX = 32;
  const padY = 56;
  const boxMap = new Map<string, { x: number; y: number; w: number; h: number }>();

  let maxRowW = 0;
  for (const g of layers.values()) {
    const rw = g.length * nodeW + (g.length - 1) * padX;
    if (rw > maxRowW) maxRowW = rw;
  }

  let y = 28;
  for (const l of [...layers.keys()].sort((a, b) => a - b)) {
    const g = layers.get(l)!;
    const rw = g.length * nodeW + (g.length - 1) * padX;
    let x = 28 + (maxRowW - rw) / 2;
    for (const lbl of g) {
      boxMap.set(lbl, { x, y, w: nodeW, h: nodeH });
      x += nodeW + padX;
    }
    y += nodeH + padY;
  }

  const width = Math.max(400, maxRowW + 56);
  const height = Math.max(220, y + 10);

  const edges: string[] = [];
  for (const [child, parent] of cfg.idom.entries()) {
    if (!parent) continue;
    const p = boxMap.get(parent);
    const c = boxMap.get(child);
    if (!p || !c) continue;
    edges.push(
      `<line x1="${p.x + p.w / 2}" y1="${p.y + p.h}" x2="${c.x + c.w / 2}" y2="${c.y}" stroke="#8b949e" stroke-width="1.6"/>`,
    );
  }

  const nodes = cfg.rpo
    .map((lbl) => {
      const b = boxMap.get(lbl)!;
      const df = [...(cfg.df.get(lbl) ?? [])];
      const dfTxt = df.length > 0 ? `DF: {${df.join(", ")}}` : "DF: ∅";
      const clipped = dfTxt.length > 26 ? dfTxt.slice(0, 23) + "..." : dfTxt;
      return `
        <g>
          <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="#161b22" stroke="#58a6ff" stroke-width="1.5"/>
          <text x="${b.x + b.w / 2}" y="${b.y + 23}" text-anchor="middle" fill="#e6edf3" font-size="12" font-weight="700" font-family="JetBrains Mono, ui-monospace, monospace">${esc(lbl)}</text>
          <text x="${b.x + b.w / 2}" y="${b.y + 42}" text-anchor="middle" fill="#8b949e" font-size="10.5" font-family="JetBrains Mono, ui-monospace, monospace">${esc(clipped)}</text>
        </g>
      `;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#0d1117;border-radius:8px;">
      ${edges.join("")}
      ${nodes}
    </svg>
  `;
}

export function renderInterferenceSVG(fn: IRFunction, k: number): string {
  const ra = allocateRegisters(fn, k);
  const nodes = ra.interference.nodes;
  const palette = ["#58a6ff", "#3fb950", "#d29922", "#f778ba", "#a371f7", "#39c5cf", "#ffa657", "#79c0ff", "#56d364", "#e3b341", "#ff9bce", "#d2a8ff"];

  const size = Math.max(460, Math.min(680, 320 + nodes.length * 22));
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 72;

  const pos = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, idx) => {
    const angle = (idx / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(n, { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
  });

  const edges = ra.interference.edges
    .map(([u, v]) => {
      const pu = pos.get(u)!;
      const pv = pos.get(v)!;
      return `<line x1="${pu.x}" y1="${pu.y}" x2="${pv.x}" y2="${pv.y}" stroke="#30363d" stroke-width="1.3"/>`;
    })
    .join("");

  const circles = nodes
    .map((n) => {
      const p = pos.get(n)!;
      const c = ra.coloring[n];
      const fill = c !== undefined ? palette[c % palette.length] : "#f85149";
      const regLbl = c !== undefined ? `R${c}` : "SP";
      return `
        <g>
          <circle cx="${p.x}" cy="${p.y}" r="22" fill="${fill}" stroke="#0d1117" stroke-width="2"/>
          <text x="${p.x}" y="${p.y - 2}" text-anchor="middle" fill="#0d1117" font-size="10" font-weight="700" font-family="JetBrains Mono, ui-monospace, monospace">${esc(n.slice(0, 7))}</text>
          <text x="${p.x}" y="${p.y + 11}" text-anchor="middle" fill="#0d1117" font-size="9.5" font-weight="700" font-family="JetBrains Mono, ui-monospace, monospace">${regLbl}</text>
        </g>
      `;
    })
    .join("");

  return `
    <div style="display:flex;flex-direction:column;gap:12px;align-items:center;width:100%;">
      <div style="font-family:var(--mono);font-size:12px;color:var(--muted);">
        Nodes: <strong style="color:var(--text)">${nodes.length}</strong> &nbsp;|&nbsp;
        Edges: <strong style="color:var(--text)">${ra.interference.edges.length}</strong> &nbsp;|&nbsp;
        Peak Pressure: <strong style="color:var(--accent)">${ra.registerPressure}</strong> &nbsp;|&nbsp;
        Spills: <strong style="color:${ra.spilled.length ? "var(--red)" : "var(--green)"}">${ra.spilled.length ? ra.spilled.join(", ") : "none"}</strong>
      </div>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="background:#0d1117;border-radius:8px;max-width:100%;">
        ${edges}
        ${circles}
      </svg>
    </div>
  `;
}
