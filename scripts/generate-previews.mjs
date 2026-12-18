import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocateRegisters,
  buildCFG,
  constructModuleSSA,
  formatInstruction,
  lowerProgram,
  parse,
} from "../dist/src/core/index.js";
import { EXAMPLES } from "../dist/src/examples.js";
import { getPresetPasses, runPipeline } from "../dist/src/passes/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "docs", "assets");
mkdirSync(outDir, { recursive: true });

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function generateCFGPreview() {
  const ex = EXAMPLES.find((e) => e.id === "licm-math");
  const mod = constructModuleSSA(lowerProgram(parse(ex.source)));
  const opt = runPipeline(mod, getPresetPasses("O3"), { iterateToFixpoint: true });
  const fn = opt.final.functions[0];
  const cfg = buildCFG(fn);

  const layers = new Map();
  layers.set(cfg.entry, 0);
  const q = [cfg.entry];
  while (q.length > 0) {
    const cur = q.shift();
    for (const s of cfg.succs.get(cur) ?? []) {
      if (!layers.has(s)) {
        layers.set(s, layers.get(cur) + 1);
        q.push(s);
      }
    }
  }
  const byLayer = new Map();
  for (const b of fn.blocks) {
    const l = layers.get(b.label) ?? 0;
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push(b);
  }

  const nodeW = 340;
  const lineH = 16;
  const padX = 48;
  const padY = 44;
  const boxes = new Map();
  let y = 58;
  let maxW = 0;
  for (const l of [...byLayer.keys()].sort((a, b) => a - b)) {
    const group = byLayer.get(l);
    const rw = group.length * nodeW + (group.length - 1) * padX;
    if (rw > maxW) maxW = rw;
  }
  for (const l of [...byLayer.keys()].sort((a, b) => a - b)) {
    const group = byLayer.get(l);
    const rw = group.length * nodeW + (group.length - 1) * padX;
    let x = 36 + (maxW - rw) / 2;
    let maxH = 0;
    for (const b of group) {
      const h = 34 + b.instructions.length * lineH + 10;
      boxes.set(b.label, { x, y, w: nodeW, h });
      if (h > maxH) maxH = h;
      x += nodeW + padX;
    }
    y += maxH + padY;
  }

  const W = Math.max(520, maxW + 120);
  const H = y + 18;
  const loopHeaders = new Set(cfg.loops.map((l) => l.header));
  const edges = [];
  for (const b of fn.blocks) {
    const f = boxes.get(b.label);
    for (const s of cfg.succs.get(b.label) ?? []) {
      const t = boxes.get(s);
      if (!t) continue;
      const isBack = cfg.loops.some((lp) => lp.header === s && lp.backEdgeSources.includes(b.label));
      if (isBack) {
        const x1 = f.x + f.w;
        const y1 = f.y + f.h / 2;
        const x2 = t.x + t.w;
        const y2 = t.y + t.h / 2;
        const cx = Math.max(x1, x2) + 52;
        edges.push(`<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="#d29922" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#arr-y)"/>`);
      } else {
        const x1 = f.x + f.w / 2;
        const y1 = f.y + f.h;
        const x2 = t.x + t.w / 2;
        const y2 = t.y;
        const my = (y1 + y2) / 2;
        edges.push(`<path d="M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}" fill="none" stroke="#58a6ff" stroke-width="1.8" marker-end="url(#arr-b)"/>`);
      }
    }
  }

  const nodes = fn.blocks
    .map((b) => {
      const box = boxes.get(b.label);
      const isEntry = b.label === cfg.entry;
      const isLoop = loopHeaders.has(b.label);
      const stroke = isEntry ? "#3fb950" : isLoop ? "#d29922" : "#30363d";
      const badge = isEntry ? "ENTRY" : isLoop ? "LOOP HDR" : "";
      const insts = b.instructions
        .map((inst, i) => `<text x="${box.x + 12}" y="${box.y + 44 + i * lineH}" fill="#c9d1d9" font-size="11" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${esc(formatInstruction(inst).slice(0, 48))}</text>`)
        .join("");
      return `
        <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="8" fill="#161b22" stroke="${stroke}" stroke-width="1.5"/>
        <rect x="${box.x}" y="${box.y}" width="${box.w}" height="26" rx="8" fill="#1f2733"/>
        <rect x="${box.x}" y="${box.y + 18}" width="${box.w}" height="8" fill="#1f2733"/>
        <text x="${box.x + 12}" y="${box.y + 17}" fill="${stroke === "#30363d" ? "#79c0ff" : stroke}" font-size="11.5" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${esc(b.label)}</text>
        ${badge ? `<text x="${box.x + box.w - 12}" y="${box.y + 16}" text-anchor="end" fill="${stroke}" font-size="9.5" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${badge}</text>` : ""}
        ${insts}
      `;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" rx="12" fill="#0d1117"/>
    <defs>
      <marker id="arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#58a6ff"/></marker>
      <marker id="arr-y" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#d29922"/></marker>
    </defs>
    <text x="24" y="32" fill="#e6edf3" font-size="15" font-weight="700" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif">optlab CFG — licm-math (-O3, ${opt.initialInstructions} → ${opt.finalInstructions} inst, -${opt.instructionReductionPct.toFixed(1)}%)</text>
    ${edges.join("\n")}
    ${nodes}
  </svg>`;
  writeFileSync(join(outDir, "preview-cfg.svg"), svg);
}

function generateRegAllocPreview() {
  const ex = EXAMPLES.find((e) => e.id === "reg-pressure");
  const mod = constructModuleSSA(lowerProgram(parse(ex.source)));
  const ra = allocateRegisters(mod.functions[0], 5);
  const nodes = ra.interference.nodes;
  const palette = ["#58a6ff", "#3fb950", "#d29922", "#f778ba", "#a371f7"];

  const W = 680;
  const H = 500;
  const cx = W / 2;
  const cy = H / 2 + 16;
  const r = 175;
  const pos = new Map();
  nodes.forEach((n, idx) => {
    const a = (idx / nodes.length) * Math.PI * 2 - Math.PI / 2;
    pos.set(n, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  });

  const edges = ra.interference.edges
    .map(([u, v]) => {
      const pu = pos.get(u);
      const pv = pos.get(v);
      return `<line x1="${pu.x}" y1="${pu.y}" x2="${pv.x}" y2="${pv.y}" stroke="#30363d" stroke-width="1.3"/>`;
    })
    .join("");

  const circles = nodes
    .map((n) => {
      const p = pos.get(n);
      const c = ra.coloring[n];
      const fill = c !== undefined ? palette[c % palette.length] : "#f85149";
      const lbl = c !== undefined ? `R${c}` : "SP";
      return `<circle cx="${p.x}" cy="${p.y}" r="22" fill="${fill}" stroke="#0d1117" stroke-width="2"/>
        <text x="${p.x}" y="${p.y - 2}" text-anchor="middle" fill="#0d1117" font-size="10" font-weight="700" font-family="ui-monospace, monospace">${esc(n.slice(0, 7))}</text>
        <text x="${p.x}" y="${p.y + 11}" text-anchor="middle" fill="#0d1117" font-size="9.5" font-weight="700" font-family="ui-monospace, monospace">${lbl}</text>`;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" rx="12" fill="#0d1117"/>
    <text x="24" y="32" fill="#e6edf3" font-size="15" font-weight="700" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif">Chaitin-Briggs Interference Graph — @stress (K=5)</text>
    <text x="24" y="52" fill="#8b949e" font-size="12" font-family="ui-monospace, monospace">nodes=${nodes.length}  edges=${ra.interference.edges.length}  peak_pressure=${ra.registerPressure}  spills=${ra.spilled.length}</text>
    ${edges}
    ${circles}
  </svg>`;
  writeFileSync(join(outDir, "preview-regalloc.svg"), svg);
}

function generatePipelinePreview() {
  const rows = EXAMPLES.map((ex) => {
    const base = constructModuleSSA(lowerProgram(parse(ex.source)));
    const o3 = runPipeline(base, getPresetPasses("O3"), { iterateToFixpoint: true });
    return {
      id: ex.id,
      before: o3.initialInstructions,
      after: o3.finalInstructions,
      pct: o3.instructionReductionPct,
    };
  });

  const maxVal = Math.max(...rows.map((r) => r.before));
  const W = 720;
  const rowH = 52;
  const H = 96 + rows.length * rowH;
  const barX = 180;
  const barMaxW = 420;

  const body = rows
    .map((r, i) => {
      const y = 76 + i * rowH;
      const bw = (r.before / maxVal) * barMaxW;
      const aw = (r.after / maxVal) * barMaxW;
      return `
        <text x="24" y="${y + 20}" fill="#e6edf3" font-size="12.5" font-weight="600" font-family="ui-monospace, monospace">${esc(r.id)}</text>
        <rect x="${barX}" y="${y + 4}" width="${bw}" height="12" rx="4" fill="#30363d"/>
        <rect x="${barX}" y="${y + 20}" width="${aw}" height="12" rx="4" fill="#3fb950"/>
        <text x="${barX + barMaxW + 14}" y="${y + 20}" fill="#8b949e" font-size="11.5" font-family="ui-monospace, monospace">${r.before} → ${r.after} (-${r.pct.toFixed(0)}%)</text>
      `;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" rx="12" fill="#0d1117"/>
    <text x="24" y="34" fill="#e6edf3" font-size="16" font-weight="700" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif">SSA Instruction Count Reduction — O0 vs O3 (fixpoint)</text>
    <rect x="24" y="48" width="12" height="10" rx="2" fill="#30363d"/><text x="42" y="57" fill="#8b949e" font-size="11" font-family="-apple-system, sans-serif">Baseline SSA (O0)</text>
    <rect x="160" y="48" width="12" height="10" rx="2" fill="#3fb950"/><text x="178" y="57" fill="#8b949e" font-size="11" font-family="-apple-system, sans-serif">Optimized (-O3)</text>
    ${body}
  </svg>`;
  writeFileSync(join(outDir, "preview-pipeline.svg"), svg);
}

generateCFGPreview();
generateRegAllocPreview();
generatePipelinePreview();
console.log("Generated SVG previews in docs/assets/");
