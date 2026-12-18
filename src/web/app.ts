import {
  constructModuleSSA,
  formatModule,
  lowerProgram,
  parse,
  runModule,
  type IRModule,
} from "../core/index.js";
import { EXAMPLES } from "../examples.js";
import { getPresetPasses, runPipeline, type OptLevel, type PipelineResult } from "../passes/index.js";
import { renderCFGSVG, renderDomTreeSVG, renderInterferenceSVG } from "./graph.js";

type ViewTab = "ir" | "diff" | "cfg" | "dom" | "regalloc" | "trace";

const exampleSelect = document.getElementById("example-select") as HTMLSelectElement;
const fnSelect = document.getElementById("fn-select") as HTMLSelectElement;
const editor = document.getElementById("source-editor") as HTMLTextAreaElement;
const lineNumbers = document.getElementById("line-numbers") as HTMLPreElement;
const errorBanner = document.getElementById("error-banner") as HTMLDivElement;
const optPills = document.getElementById("opt-pills") as HTMLDivElement;
const kSlider = document.getElementById("k-slider") as HTMLInputElement;
const kValue = document.getElementById("k-value") as HTMLElement;
const argsInput = document.getElementById("args-input") as HTMLInputElement;
const runBtn = document.getElementById("run-btn") as HTMLButtonElement;
const verifyBadge = document.getElementById("verify-badge") as HTMLSpanElement;
const metricsStrip = document.getElementById("metrics-strip") as HTMLDivElement;
const viewTabs = document.getElementById("view-tabs") as HTMLElement;
const viewBody = document.getElementById("view-body") as HTMLDivElement;
const pipelineList = document.getElementById("pipeline-list") as HTMLDivElement;
const passNotes = document.getElementById("pass-notes") as HTMLDivElement;
const fixpointToggle = document.getElementById("fixpoint-toggle") as HTMLInputElement;

let currentLevel: OptLevel = "O3";
let currentTab: ViewTab = "ir";
let selectedSnapshotIdx = -1; // -1 means final output
let currentPipeline: PipelineResult | undefined;
let selectedFnName: string | undefined;
let highlightedReg: string | undefined;
let lastTraceHTML = "";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function updateLineNumbers(): void {
  const count = editor.value.split("\n").length;
  lineNumbers.textContent = Array.from({ length: count }, (_, i) => i + 1).join("\n");
}

function highlightIR(text: string): string {
  return esc(text)
    .replace(/^(\s*)(fn)( @[\w]+)/gm, '$1<span class="tok-kw">$2</span><span class="tok-fn">$3</span>')
    .replace(/^([a-zA-Z_][\w.]*:)$/gm, '<span class="tok-lbl">$1</span>')
    .replace(/\b(phi|copy|add|sub|mul|div|rem|shl|shr|and|or|xor|eq|ne|lt|le|gt|ge|neg|not|bnot|call|br|cbr|ret)\b/g, '<span class="tok-op">$1</span>')
    .replace(/%([a-zA-Z_][\w.]*)/g, (_m, name: string) => {
      const cls = highlightedReg === name ? "tok-reg hl" : "tok-reg";
      return `<span class="${cls}" data-reg="${name}">%${name}</span>`;
    })
    .replace(/\b(-?\d+)\b/g, '<span class="tok-num">$1</span>');
}

function getActiveModule(): IRModule | undefined {
  if (!currentPipeline) return undefined;
  if (selectedSnapshotIdx >= 0 && selectedSnapshotIdx < currentPipeline.snapshots.length) {
    return currentPipeline.snapshots[selectedSnapshotIdx].module;
  }
  return currentPipeline.final;
}

function getPreviousModule(): IRModule | undefined {
  if (!currentPipeline) return undefined;
  if (selectedSnapshotIdx === 0) return currentPipeline.initial;
  if (selectedSnapshotIdx > 0) return currentPipeline.snapshots[selectedSnapshotIdx - 1].module;
  return currentPipeline.initial;
}

function renderDiff(before: string, after: string, leftTitle: string, rightTitle: string): string {
  const bl = before.split("\n");
  const al = after.split("\n");
  const bSet = new Set(bl);
  const aSet = new Set(al);

  const leftRows = bl
    .map((line) => `<div class="diff-line ${!aSet.has(line) ? "rem" : ""}">${esc(line || " ")}</div>`)
    .join("");
  const rightRows = al
    .map((line) => `<div class="diff-line ${!bSet.has(line) ? "add" : ""}">${esc(line || " ")}</div>`)
    .join("");

  return `
    <div class="diff-grid">
      <div class="diff-col"><header>${esc(leftTitle)}</header><div class="diff-lines">${leftRows}</div></div>
      <div class="diff-col"><header>${esc(rightTitle)}</header><div class="diff-lines">${rightRows}</div></div>
    </div>
  `;
}

function renderView(): void {
  const mod = getActiveModule();
  if (!mod) {
    viewBody.innerHTML = `<div style="color:var(--muted);font-family:var(--mono)">Fix compile errors to inspect IR.</div>`;
    return;
  }

  const fn = mod.functions.find((f) => f.name === selectedFnName) ?? mod.functions[0];
  if (!fn) return;

  if (currentTab === "ir") {
    viewBody.innerHTML = `<pre class="ir-code">${highlightIR(formatModule(mod))}</pre>`;
    viewBody.querySelectorAll(".tok-reg").forEach((el) => {
      el.addEventListener("click", () => {
        const name = (el as HTMLElement).dataset.reg;
        highlightedReg = highlightedReg === name ? undefined : name;
        renderView();
      });
    });
    return;
  }

  if (currentTab === "diff") {
    const prev = getPreviousModule()!;
    const snap = selectedSnapshotIdx >= 0 ? currentPipeline?.snapshots[selectedSnapshotIdx] : undefined;
    const leftLabel = snap ? `Before ${snap.passId}` : "Initial SSA (O0)";
    const rightLabel = snap ? `After ${snap.passId} (${snap.transformations} edits)` : `Final (-${currentLevel})`;
    viewBody.innerHTML = renderDiff(formatModule(prev), formatModule(mod), leftLabel, rightLabel);
    return;
  }

  if (currentTab === "cfg") {
    viewBody.innerHTML = `<div class="svg-wrap">${renderCFGSVG(fn)}</div>`;
    return;
  }

  if (currentTab === "dom") {
    viewBody.innerHTML = `<div class="svg-wrap">${renderDomTreeSVG(fn)}</div>`;
    return;
  }

  if (currentTab === "regalloc") {
    const k = parseInt(kSlider.value, 10) || 4;
    viewBody.innerHTML = `<div class="svg-wrap">${renderInterferenceSVG(fn, k)}</div>`;
    return;
  }

  if (currentTab === "trace") {
    if (!lastTraceHTML) runVM();
    viewBody.innerHTML = lastTraceHTML;
  }
}

function renderPipeline(): void {
  if (!currentPipeline) {
    pipelineList.innerHTML = "";
    passNotes.innerHTML = "";
    return;
  }

  const finalCard = `
    <div class="pass-item ${selectedSnapshotIdx === -1 ? "active" : ""}" data-idx="-1">
      <div class="pass-item-top">
        <span>Final Output (-${currentLevel})</span>
        <span class="dot-on">${currentPipeline.instructionReductionPct >= 0 ? "-" : "+"}${Math.abs(currentPipeline.instructionReductionPct).toFixed(1)}%</span>
      </div>
      <div class="pass-item-meta">
        <span>${currentPipeline.initialInstructions} → ${currentPipeline.finalInstructions} inst</span>
        <span>${currentPipeline.totalTransformations} edits</span>
      </div>
    </div>
  `;

  const items = currentPipeline.snapshots
    .map((s, idx) => {
      const delta = s.instructionsAfter - s.instructionsBefore;
      const deltaStr = delta === 0 ? "±0" : delta < 0 ? `${delta}` : `+${delta}`;
      return `
        <div class="pass-item ${selectedSnapshotIdx === idx ? "active" : ""}" data-idx="${idx}">
          <div class="pass-item-top">
            <span><span class="${s.changed ? "dot-on" : "dot-off"}">●</span> ${esc(s.passId)}</span>
            <span style="font-family:var(--mono);font-size:11px;color:var(--muted)">${s.durationMs.toFixed(2)}ms</span>
          </div>
          <div class="pass-item-meta">
            <span>${s.transformations} edits</span>
            <span>${s.instructionsBefore} → ${s.instructionsAfter} (${deltaStr})</span>
          </div>
        </div>
      `;
    })
    .join("");

  pipelineList.innerHTML = finalCard + items;
  pipelineList.querySelectorAll(".pass-item").forEach((el) => {
    el.addEventListener("click", () => {
      selectedSnapshotIdx = parseInt((el as HTMLElement).dataset.idx ?? "-1", 10);
      renderPipeline();
      renderView();
    });
  });

  const activeSnap =
    selectedSnapshotIdx >= 0 ? currentPipeline.snapshots[selectedSnapshotIdx] : undefined;
  if (activeSnap && activeSnap.notes.length > 0) {
    passNotes.innerHTML = activeSnap.notes.map((n) => `<div>• ${esc(n)}</div>`).join("");
  } else if (activeSnap) {
    passNotes.innerHTML = `<div>No transformations applied by ${esc(activeSnap.passId)}.</div>`;
  } else {
    passNotes.innerHTML = `<div>Click any pass above to inspect its IR snapshot, diff, and transformation log.</div>`;
  }
}

function runVM(): void {
  if (!currentPipeline) return;
  const rawArgs = argsInput.value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => parseInt(s, 10) | 0);
  const entry = currentPipeline.final.functions.some((f) => f.name === "main")
    ? "main"
    : selectedFnName ?? currentPipeline.final.functions[0]?.name;

  try {
    const base = runModule(currentPipeline.initial, { entry, args: rawArgs });
    const opt = runModule(currentPipeline.final, {
      entry,
      args: rawArgs,
      recordTrace: true,
      maxTraceEvents: 250,
    });
    const equiv = base.returnValue === opt.returnValue && JSON.stringify(base.output) === JSON.stringify(opt.output);
    const speedup = opt.steps > 0 ? (base.steps / opt.steps).toFixed(2) : "1.00";

    const rows = opt.trace
      .map(
        (ev) => `
          <tr>
            <td>${ev.step}</td>
            <td>@${esc(ev.function)}</td>
            <td style="color:#79c0ff">${esc(ev.block)}</td>
            <td>${esc(ev.instruction)}</td>
            <td style="color:#39c5cf">${ev.value !== undefined ? ev.value : ""}</td>
          </tr>
        `,
      )
      .join("");

    lastTraceHTML = `
      <div class="trace-summary">
        <div class="trace-card"><div class="lbl">Return Value</div><div class="big" style="color:var(--green)">${opt.returnValue}</div></div>
        <div class="trace-card"><div class="lbl">VM Steps</div><div class="big">${base.steps} → ${opt.steps}</div></div>
        <div class="trace-card"><div class="lbl">Speedup</div><div class="big" style="color:var(--accent)">${speedup}x</div></div>
        <div class="trace-card"><div class="lbl">Equivalence</div><div class="big" style="color:${equiv ? "var(--green)" : "var(--red)"}">${equiv ? "MATCH" : "DIFF"}</div></div>
      </div>
      ${opt.output.length > 0 ? `<div style="margin-bottom:10px;font-family:var(--mono);font-size:12px;color:var(--cyan)">stdout: ${esc(opt.output.join(", "))}</div>` : ""}
      <table class="trace-table">
        <thead><tr><th>#</th><th>Fn</th><th>Block</th><th>Instruction</th><th>Val</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  } catch (err) {
    lastTraceHTML = `<div class="error-banner">${esc(err instanceof Error ? err.message : String(err))}</div>`;
  }
}

function compile(): void {
  updateLineNumbers();
  try {
    const ast = parse(editor.value);
    const mod = constructModuleSSA(lowerProgram(ast));
    const passes = getPresetPasses(currentLevel);
    currentPipeline = runPipeline(mod, passes, {
      verifyEach: true,
      iterateToFixpoint: fixpointToggle.checked,
    });
    errorBanner.classList.add("hidden");

    const fnNames = currentPipeline.final.functions.map((f) => f.name);
    if (!selectedFnName || !fnNames.includes(selectedFnName)) {
      selectedFnName = fnNames[0];
    }
    fnSelect.innerHTML = fnNames
      .map((n) => `<option value="${esc(n)}" ${n === selectedFnName ? "selected" : ""}>@${esc(n)}</option>`)
      .join("");

    verifyBadge.textContent = currentPipeline.allVerified ? "SSA OK" : "SSA ERR";
    verifyBadge.className = `badge ${currentPipeline.allVerified ? "ok" : "err"}`;

    metricsStrip.innerHTML = `
      <div class="metric-card"><span class="label">Instructions</span><span class="val ${currentPipeline.finalInstructions < currentPipeline.initialInstructions ? "good" : ""}">${currentPipeline.initialInstructions} → ${currentPipeline.finalInstructions}</span></div>
      <div class="metric-card"><span class="label">Blocks</span><span class="val">${currentPipeline.initialBlocks} → ${currentPipeline.finalBlocks}</span></div>
      <div class="metric-card"><span class="label">Reduction</span><span class="val good">${currentPipeline.instructionReductionPct.toFixed(1)}%</span></div>
    `;

    lastTraceHTML = "";
    renderPipeline();
    renderView();
  } catch (err) {
    currentPipeline = undefined;
    errorBanner.textContent = err instanceof Error ? err.message : String(err);
    errorBanner.classList.remove("hidden");
    verifyBadge.textContent = "ERROR";
    verifyBadge.className = "badge err";
    renderPipeline();
    renderView();
  }
}

// Populate examples
exampleSelect.innerHTML = EXAMPLES.map(
  (ex) => `<option value="${esc(ex.id)}">${esc(ex.title)}</option>`,
).join("");

function loadExample(id: string): void {
  const ex = EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0];
  editor.value = ex.source;
  argsInput.value = ex.args.join(", ");
  selectedFnName = ex.entry;
  selectedSnapshotIdx = -1;
  compile();
}

exampleSelect.addEventListener("change", () => loadExample(exampleSelect.value));
fnSelect.addEventListener("change", () => {
  selectedFnName = fnSelect.value;
  renderView();
});

let debounceTimer: number | undefined;
editor.addEventListener("input", () => {
  updateLineNumbers();
  window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(compile, 160);
});

editor.addEventListener("scroll", () => {
  lineNumbers.scrollTop = editor.scrollTop;
});

optPills.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    optPills.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentLevel = btn.dataset.level as OptLevel;
    selectedSnapshotIdx = -1;
    compile();
  });
});

kSlider.addEventListener("input", () => {
  kValue.textContent = kSlider.value;
  if (currentTab === "regalloc") renderView();
});

fixpointToggle.addEventListener("change", () => {
  selectedSnapshotIdx = -1;
  compile();
});

runBtn.addEventListener("click", () => {
  compile();
  runVM();
  currentTab = "trace";
  viewTabs.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.tab === "trace"));
  renderView();
});

viewTabs.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    viewTabs.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentTab = btn.dataset.tab as ViewTab;
    renderView();
  });
});

loadExample(EXAMPLES[0].id);
