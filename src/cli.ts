#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocateRegisters,
  buildCFG,
  constructModuleSSA,
  countBlocks,
  countInstructions,
  exportCFGDot,
  exportDomTreeDot,
  exportInterferenceDot,
  formatModule,
  lowerProgram,
  parse,
  runModule,
  verifyModule,
} from "./core/index.js";
import { EXAMPLES } from "./examples.js";
import {
  ALL_PASSES,
  getPresetPasses,
  PASS_REGISTRY,
  runPipeline,
  type OptLevel,
} from "./passes/index.js";
import { startServer } from "./web/server.js";

const COLOR = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
};

function useColor(): boolean {
  return process.stdout.isTTY && !process.env.NO_COLOR;
}

function c(color: string, text: string): string {
  return useColor() ? `${color}${text}${COLOR.reset}` : text;
}

function printHelp(): void {
  console.log(`${c(COLOR.bold + COLOR.cyan, "optlab")} — Interactive SSA Compiler IR Workbench & Optimizer

${c(COLOR.bold, "USAGE:")}
  optlab <command> [file|example-id] [options]

${c(COLOR.bold, "COMMANDS:")}
  ir       <file>            Compile source to SSA IR and print it
  opt      <file>            Run optimization pipeline and show metrics + IR
  run      <file>            Compile, optimize, verify, and execute in IR VM
  cfg      <file>            Export CFG as Graphviz DOT (or --dom for dom tree)
  regalloc <file>            Run Chaitin-Briggs graph-coloring register allocation
  verify   <file>            Verify SSA & CFG invariants
  passes                     List all available optimization passes
  examples                   List built-in example programs
  serve                      Launch the interactive web studio

${c(COLOR.bold, "OPTIONS:")}
  -O0, -O1, -O2, -O3         Optimization level preset (default: -O3)
  --passes a,b,c             Custom comma-separated pass pipeline
  --fixpoint                 Iterate pipeline until convergence
  --fn <name>                Target function for cfg / regalloc / run
  --args 1,2,3               Integer arguments passed to entry function
  -k <n>                     Number of physical registers for regalloc (default: 4)
  --dot                      Output Graphviz DOT for regalloc
  --json                     Output structured JSON
  --port <n>                 Port for serve (default: 4173)
  -h, --help                 Show this help message
`);
}

function loadSource(target?: string): { source: string; name: string; defaultEntry?: string; defaultArgs?: number[] } {
  if (!target) {
    throw new Error("Missing input file or example id. Try `optlab examples`.");
  }
  const ex = EXAMPLES.find((e) => e.id === target);
  if (ex) {
    return {
      source: ex.source,
      name: ex.id,
      defaultEntry: ex.entry,
      defaultArgs: ex.args,
    };
  }
  return { source: readFileSync(target, "utf8"), name: target };
}

function parseFlags(argv: string[]) {
  const positionals: string[] = [];
  let optLevel: OptLevel = "O3";
  let customPasses: string[] | undefined;
  let fixpoint = false;
  let fnName: string | undefined;
  let args: number[] | undefined;
  let k = 4;
  let dot = false;
  let dom = false;
  let json = false;
  let port = 4173;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-O0" || a === "-O1" || a === "-O2" || a === "-O3") {
      optLevel = a.slice(1) as OptLevel;
    } else if (a === "--passes") {
      customPasses = (argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--fixpoint") {
      fixpoint = true;
    } else if (a === "--fn") {
      fnName = argv[++i];
    } else if (a === "--args") {
      args = (argv[++i] ?? "").split(",").filter(Boolean).map((n) => parseInt(n, 10) | 0);
    } else if (a === "-k") {
      k = Math.max(1, parseInt(argv[++i] ?? "4", 10) || 4);
    } else if (a === "--dot") {
      dot = true;
    } else if (a === "--dom") {
      dom = true;
    } else if (a === "--json") {
      json = true;
    } else if (a === "--port") {
      port = parseInt(argv[++i] ?? "4173", 10) || 4173;
    } else if (a === "-h" || a === "--help") {
      printHelp();
      process.exit(0);
    } else {
      positionals.push(a);
    }
  }

  return { positionals, optLevel, customPasses, fixpoint, fnName, args, k, dot, dom, json, port };
}

function resolvePasses(optLevel: OptLevel, customPasses?: string[]) {
  if (!customPasses) return getPresetPasses(optLevel);
  return customPasses.map((id) => {
    const p = PASS_REGISTRY.get(id);
    if (!p) {
      throw new Error(`Unknown pass '${id}'. Run 'optlab passes' to list available passes.`);
    }
    return p;
  });
}

function main(): void {
  const argv = process.argv.slice(2);
  const { positionals, optLevel, customPasses, fixpoint, fnName, args, k, dot, dom, json, port } = parseFlags(argv);
  const cmd = positionals[0];

  if (!cmd || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "passes") {
    if (json) {
      console.log(JSON.stringify(ALL_PASSES.map((p) => ({ id: p.id, name: p.name, description: p.description })), null, 2));
      return;
    }
    console.log(c(COLOR.bold, "Available optimization passes:\n"));
    for (const p of ALL_PASSES) {
      console.log(`  ${c(COLOR.cyan, p.id.padEnd(14))} ${c(COLOR.bold, p.name)}`);
      console.log(`                 ${c(COLOR.dim, p.description)}`);
    }
    return;
  }

  if (cmd === "examples") {
    if (json) {
      console.log(JSON.stringify(EXAMPLES.map(({ id, title, description, entry, args: a }) => ({ id, title, description, entry, args: a })), null, 2));
      return;
    }
    console.log(c(COLOR.bold, "Built-in example programs:\n"));
    for (const ex of EXAMPLES) {
      console.log(`  ${c(COLOR.green, ex.id.padEnd(18))} ${ex.title}`);
      console.log(`                     ${c(COLOR.dim, ex.description)}`);
    }
    return;
  }

  if (cmd === "serve") {
    const webDir = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
    startServer(webDir, port);
    return;
  }

  const input = loadSource(positionals[1]);
  const ast = parse(input.source);
  const mod = constructModuleSSA(lowerProgram(ast));

  if (cmd === "ir") {
    if (json) {
      console.log(JSON.stringify(mod, null, 2));
    } else {
      console.log(formatModule(mod));
    }
    return;
  }

  if (cmd === "verify") {
    const res = verifyModule(mod);
    if (json) {
      console.log(JSON.stringify(res, null, 2));
      if (!res.valid) process.exit(1);
      return;
    }
    if (res.valid) {
      console.log(c(COLOR.green, `PASS: ${input.name} satisfies all CFG & SSA invariants.`));
    } else {
      console.error(c(COLOR.red, `FAIL: ${res.errors.length} verification error(s):`));
      for (const err of res.errors) {
        console.error(`  - [${err.function}${err.block ? ":" + err.block : ""}] ${err.message}`);
      }
      process.exit(1);
    }
    return;
  }

  const passes = resolvePasses(optLevel, customPasses);
  const pipeline = runPipeline(mod, passes, {
    verifyEach: true,
    iterateToFixpoint: fixpoint,
  });

  if (cmd === "opt") {
    if (json) {
      console.log(
        JSON.stringify(
          {
            initialInstructions: pipeline.initialInstructions,
            finalInstructions: pipeline.finalInstructions,
            initialBlocks: pipeline.initialBlocks,
            finalBlocks: pipeline.finalBlocks,
            instructionReductionPct: Number(pipeline.instructionReductionPct.toFixed(2)),
            totalTransformations: pipeline.totalTransformations,
            allVerified: pipeline.allVerified,
            passes: pipeline.snapshots.map((s) => ({
              passId: s.passId,
              changed: s.changed,
              transformations: s.transformations,
              instructionsBefore: s.instructionsBefore,
              instructionsAfter: s.instructionsAfter,
              durationMs: Number(s.durationMs.toFixed(3)),
              notes: s.notes,
            })),
            ir: formatModule(pipeline.final),
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(c(COLOR.bold + COLOR.cyan, `=== optlab optimization report (${input.name}, -${optLevel}) ===`));
    console.log(
      `Instructions: ${pipeline.initialInstructions} -> ${pipeline.finalInstructions} ` +
        c(
          pipeline.instructionReductionPct > 0 ? COLOR.green : COLOR.dim,
          `(${pipeline.instructionReductionPct >= 0 ? "-" : "+"}${Math.abs(pipeline.instructionReductionPct).toFixed(1)}%)`,
        ) +
        `  |  Blocks: ${pipeline.initialBlocks} -> ${pipeline.finalBlocks}  |  Verified: ` +
        (pipeline.allVerified ? c(COLOR.green, "OK") : c(COLOR.red, "FAIL")),
    );
    console.log();
    for (const s of pipeline.snapshots) {
      const marker = s.changed ? c(COLOR.green, "●") : c(COLOR.dim, "○");
      const delta = s.instructionsAfter - s.instructionsBefore;
      const deltaStr = delta === 0 ? " 0" : delta < 0 ? `${delta}` : `+${delta}`;
      console.log(
        `  ${marker} ${s.passId.padEnd(13)} ${String(s.transformations).padStart(3)} edits  ` +
          `inst: ${String(s.instructionsBefore).padStart(3)} -> ${String(s.instructionsAfter).padStart(3)} (${deltaStr.padStart(3)})  ` +
          c(COLOR.dim, `${s.durationMs.toFixed(2)}ms`),
      );
    }
    console.log();
    console.log(formatModule(pipeline.final));
    return;
  }

  if (cmd === "cfg") {
    const fn = fnName
      ? pipeline.final.functions.find((f) => f.name === fnName)
      : pipeline.final.functions[0];
    if (!fn) throw new Error(`Function '${fnName}' not found`);
    if (dot || dom) {
      console.log(dom ? exportDomTreeDot(fn) : exportCFGDot(fn));
      return;
    }
    const cfg = buildCFG(fn);
    if (json) {
      console.log(
        JSON.stringify(
          {
            function: fn.name,
            entry: cfg.entry,
            rpo: cfg.rpo,
            idom: Object.fromEntries(cfg.idom.entries()),
            df: Object.fromEntries([...cfg.df.entries()].map(([k2, v]) => [k2, [...v]])),
            loops: cfg.loops.map((l) => ({
              header: l.header,
              backEdgeSources: l.backEdgeSources,
              blocks: [...l.blocks],
            })),
          },
          null,
          2,
        ),
      );
      return;
    }
    console.log(exportCFGDot(fn));
    return;
  }

  if (cmd === "regalloc") {
    const fn = fnName
      ? pipeline.final.functions.find((f) => f.name === fnName)
      : pipeline.final.functions[0];
    if (!fn) throw new Error(`Function '${fnName}' not found`);
    if (dot) {
      console.log(exportInterferenceDot(fn, k));
      return;
    }
    const ra = allocateRegisters(fn, k);
    if (json) {
      console.log(JSON.stringify(ra, null, 2));
      return;
    }
    console.log(c(COLOR.bold + COLOR.cyan, `=== Register Allocation: @${fn.name} (k=${k}) ===`));
    console.log(`Virtual regs: ${ra.interference.nodes.length}  |  Interference edges: ${ra.interference.edges.length}  |  Peak pressure: ${ra.registerPressure}`);
    console.log(`Spilled: ${ra.spilled.length === 0 ? c(COLOR.green, "none") : c(COLOR.red, ra.spilled.join(", "))}`);
    console.log();
    for (const node of ra.interference.nodes) {
      const col = ra.coloring[node];
      const badge = col !== undefined ? c(COLOR.green, `R${col}`) : c(COLOR.red, "SPILL");
      console.log(`  %${node.padEnd(16)} -> ${badge}   ${c(COLOR.dim, `deg=${ra.interference.adj[node].length}`)}`);
    }
    return;
  }

  if (cmd === "run") {
    const entry = fnName ?? input.defaultEntry;
    const runArgs = args ?? input.defaultArgs ?? [];
    const baseRes = runModule(mod, { entry, args: runArgs });
    const optRes = runModule(pipeline.final, { entry, args: runArgs });
    if (json) {
      console.log(
        JSON.stringify(
          {
            returnValue: optRes.returnValue,
            output: optRes.output,
            baselineSteps: baseRes.steps,
            optimizedSteps: optRes.steps,
            speedupRatio: optRes.steps > 0 ? Number((baseRes.steps / optRes.steps).toFixed(2)) : 1,
            equivalent: baseRes.returnValue === optRes.returnValue,
            instructions: { before: countInstructions(mod), after: countInstructions(pipeline.final) },
            blocks: { before: countBlocks(mod), after: countBlocks(pipeline.final) },
          },
          null,
          2,
        ),
      );
      return;
    }
    console.log(c(COLOR.bold + COLOR.cyan, `=== optlab run (${input.name}, -${optLevel}) ===`));
    console.log(`Return value: ${c(COLOR.bold + COLOR.green, String(optRes.returnValue))}`);
    if (optRes.output.length > 0) {
      console.log(`Output:       ${optRes.output.join(", ")}`);
    }
    const equiv = baseRes.returnValue === optRes.returnValue && JSON.stringify(baseRes.output) === JSON.stringify(optRes.output);
    console.log(`Equivalence:  ${equiv ? c(COLOR.green, "MATCH (O0 == " + optLevel + ")") : c(COLOR.red, "MISMATCH!")}`);
    console.log(`VM steps:     ${baseRes.steps} -> ${optRes.steps} (${optRes.steps > 0 ? (baseRes.steps / optRes.steps).toFixed(2) : "1.00"}x)`);
    return;
  }

  throw new Error(`Unknown command '${cmd}'. Run 'optlab --help'.`);
}

try {
  main();
} catch (err) {
  console.error(c(COLOR.red, `Error: ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
}
