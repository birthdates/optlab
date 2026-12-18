# optlab

> **Interactive SSA Compiler IR Workbench, Optimization Pass Studio, Chaitin–Briggs Register Allocator & Virtual Interpreter**

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](./LICENSE)
[![CI](https://github.com/birthdates/optlab/actions/workflows/ci.yml/badge.svg)](https://github.com/birthdates/optlab/actions/workflows/ci.yml)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Runtime Dependencies](https://img.shields.io/badge/runtime%20deps-0-success.svg)](#architecture)

`optlab` is a **zero-runtime-dependency** TypeScript compiler engineering workbench. Write a C-inspired program (**OptLang**), lower it to a Control Flow Graph (CFG), construct minimal **Static Single Assignment (SSA)** form via Cytron et al., step through **7 classic compiler optimization passes** with before/after IR diffs and automated **SSA invariant verification**, visualize dominator trees and **Chaitin–Briggs graph-coloring register allocation**, and execute the IR in a **step-traced virtual interpreter**—both in the browser and from the terminal.

---

## Visual Previews

### Optimization Impact (`O0` vs `-O3 --fixpoint`)
Generated directly from `optlab` running on all 6 built-in benchmark examples:

![optlab optimization pipeline chart](docs/assets/preview-pipeline.svg)

### Control Flow Graph (`licm-math`, `-O3`)
Loop-invariant expressions are hoisted out of the loop into `entry:`, strength-reduced to shifts, and verified:

![optlab CFG preview](docs/assets/preview-cfg.svg)

### Chaitin–Briggs Register Allocation (`@stress`, `K=5`)
Backward dataflow liveness analysis constructs the interference graph and colors virtual registers with `R0`–`R4` (red = `SPILL`):

![optlab register allocation interference graph](docs/assets/preview-regalloc.svg)

---

## Features

- **OptLang Frontend**: Full lexer (decimal, `0x` hex, `0b` binary, comments, source spans) and recursive-descent parser with C precedence, `if`/`else if`/`else`, `while`, `for`, `break`, `continue`, short-circuit `&&`/`||`, ternary `?:`, recursion, and `print(...)`.
- **CFG & Dominance Analysis**: Cooper–Harvey–Kennedy iterative dominators, dominance frontiers, reverse post-order (RPO), natural loop discovery, and Φ-aware backward liveness analysis.
- **Minimal SSA Construction**: Cytron et al. (1991) iterated dominance-frontier Φ-insertion and dominator-tree DFS renaming.
- **7 Verification-Checked Optimization Passes**:
  | Pass ID | Algorithm | What it does |
  | :--- | :--- | :--- |
  | `sccp` | Wegman–Zadeck Lattice Propagation | Simultaneously folds constants and prunes unreachable CFG branches |
  | `simplify` | Algebraic & Strength Reduction | Constant folds, applies identities (`x+0`, `x-x`, `x*1`), converts `x * 2^k` → `x << k` |
  | `copyprop` | Copy & Trivial Φ Propagation | Eliminates redundant copies and single-value Φ-nodes |
  | `gvn` | Dominator-Tree Value Numbering | Eliminates redundant and commutative subexpressions across dominated blocks |
  | `licm` | Loop-Invariant Code Motion | Synthesizes/reuses loop preheaders and hoists pure loop-invariant code |
  | `dce` | Mark-Sweep Dead Code Elimination | Keeps terminators and side-effecting calls; sweeps dead definitions |
  | `cfg-simplify` | CFG Cleanup | Folds constant/same-target branches, removes dead blocks, merges linear chains |
- **SSA Invariant Verifier**: Validates block terminators, Φ-node positioning, predecessor edge matching, single-definition property, and dominance of every use after every pass.
- **Chaitin–Briggs Register Allocator**: Builds interference graphs from backward liveness with copy-coalescing hints, simplify/spill stack selection, and K-coloring metrics.
- **Direct SSA Virtual Interpreter**: Executes SSA IR with parallel Φ-copy semantics, call stack, `print` stdout buffer, step/cycle counters, and O0-vs-O3 equivalence verification.
- **Interactive Web Studio**: Live editor, clickable `%reg` def-use highlighting, side-by-side pass diffs, SVG CFG / Dominator Tree / Interference Graph renderers, pass pipeline playback, and live VM trace table.
- **Scriptable CLI**: ANSI optimization reports, `--json` machine-readable output, and Graphviz `.dot` exports for CFG, Dominator Tree, and Interference Graph.

---

## Quick Start

```bash
git clone https://github.com/birthdates/optlab.git
cd optlab
npm install
npm run build
npm test
```

### Launch the Interactive Web Studio

```bash
npm run serve
# -> optlab studio running at http://localhost:4173
```

---

## CLI Usage & Real Output

```bash
# List built-in examples and passes
node dist/src/cli.js examples
node dist/src/cli.js passes

# Optimize with -O3 and iterate to fixpoint
node dist/src/cli.js opt licm-math -O3 --fixpoint

# Verify SSA & dominance invariants
node dist/src/cli.js verify examples/gcd.ol

# Execute and prove O0 == O3 semantic equivalence
node dist/src/cli.js run constant-branch -O3

# Export Graphviz DOT graphs
node dist/src/cli.js cfg gcd --dot > gcd-cfg.dot
node dist/src/cli.js cfg gcd --dom > gcd-dom.dot
node dist/src/cli.js regalloc reg-pressure -k 4 --dot > ig.dot

# Machine-readable JSON output for tooling/CI
node dist/src/cli.js opt licm-math -O3 --json
```

### Example Terminal Output

```text
=== optlab optimization report (licm-math, -O3) ===
Instructions: 43 -> 13 (-69.8%)  |  Blocks: 5 -> 4  |  Verified: OK

  ● sccp            2 edits  inst:  43 ->  43 (  0)  0.88ms
  ● simplify        5 edits  inst:  43 ->  43 (  0)  0.17ms
  ● copyprop       16 edits  inst:  43 ->  35 ( -8)  0.23ms
  ● gvn             3 edits  inst:  35 ->  35 (  0)  0.19ms
  ● licm            8 edits  inst:  35 ->  35 (  0)  0.22ms
  ● simplify        1 edits  inst:  35 ->  35 (  0)  0.01ms
  ● copyprop       12 edits  inst:  35 ->  31 ( -4)  0.05ms
  ● dce            15 edits  inst:  31 ->  16 (-15)  0.11ms
  ● cfg-simplify    1 edits  inst:  16 ->  15 ( -1)  0.16ms
  ● simplify        1 edits  inst:  15 ->  15 (  0)  0.01ms
  ● copyprop        2 edits  inst:  15 ->  14 ( -1)  0.02ms
  ● simplify        1 edits  inst:  14 ->  14 (  0)  0.00ms
  ● copyprop        2 edits  inst:  14 ->  13 ( -1)  0.02ms

fn @main(%n.0, %a.0, %b.0) {
entry:
  %t1.1 = shl %a.0, 3
  %t2.1 = shl %b.0, 2
  %t3.1 = add %t1.1, %t2.1
  br for.cond.0
for.cond.0:
  %i.1 = phi [ entry: 0 ], [ for.body.1: %t13.1 ]
  %sum.1 = phi [ entry: 0 ], [ for.body.1: %t10.1 ]
  %t0.1 = lt %i.1, %n.0
  cbr %t0.1, for.body.1, for.exit.3
for.body.1:
  %t9.1 = add %sum.1, %i.1
  %t10.1 = add %t9.1, %t3.1
  %t13.1 = add %i.1, 1
  br for.cond.0
for.exit.3:
  ret %sum.1
}
```

---

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for algorithm details and [docs/LANGUAGE.md](docs/LANGUAGE.md) for the OptLang grammar specification.

```text
optlab/
├── src/
│   ├── core/        # Lexer, parser, AST, IR, lowering, CFG, SSA, verifier, regalloc, VM, DOT export
│   ├── passes/      # sccp, simplify, copyprop, gvn, licm, dce, cfg-simplify, pipeline runner
│   ├── web/         # Zero-dep interactive studio (HTML/CSS/TS + SVG graph renderers + static server)
│   ├── cli.ts       # Full-featured CLI with ANSI reports, JSON, and DOT output
│   └── examples.ts  # Built-in benchmark & showcase programs
├── examples/        # Standalone .ol source files
├── tests/           # Unit, property/invariant, E2E equivalence, and CLI tests (node:test)
├── scripts/         # Web bundler (esbuild) & automated SVG preview generator
├── docs/            # Architecture, language spec, and generated visual previews
└── .github/workflows/ci.yml
```

## Testing & CI

```bash
npm run typecheck   # Strict TypeScript check for both Node and browser targets
npm run build       # Compiles core/CLI and bundles the web studio into dist/web/
npm test            # Runs 23 unit, invariant, equivalence, and CLI tests
```

GitHub Actions (`.github/workflows/ci.yml`) runs typechecking, full builds, the entire test suite, and CLI verification across Node 20 and Node 22.

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](./LICENSE) for the full text.
