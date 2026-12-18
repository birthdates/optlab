# optlab Architecture

`optlab` is structured as a zero-runtime-dependency, strictly typed TypeScript compiler workbench with clean phase separation between frontend, SSA IR core, optimization passes, backend register allocation, virtual interpreter, CLI, and interactive browser studio.

## Pipeline

```
OptLang Source
    │
    ▼
Lexer (src/core/lexer.ts)          ──► Token[] with line/column spans
    │
    ▼
Parser (src/core/parser.ts)        ──► Typed AST (src/core/ast.ts)
    │
    ▼
CFG Lowering (src/core/lower.ts)   ──► Three-Address Code (TAC) BasicBlocks
    │
    ▼
SSA Builder (src/core/ssa.ts)      ──► Cytron et al. Φ-placement & renaming
    │
    ▼
Pass Pipeline (src/passes/)        ──► Snapshots + per-pass SSA verification
    │   ├── sccp         (Wegman-Zadeck Sparse Conditional Constant Propagation)
    │   ├── simplify     (Algebraic identities & power-of-2 strength reduction)
    │   ├── copyprop     (Copy & trivial phi propagation)
    │   ├── gvn          (Dominator-tree Global Value Numbering / CSE)
    │   ├── licm         (Loop-Invariant Code Motion with preheader synthesis)
    │   ├── dce          (Mark-sweep Dead Code Elimination)
    │   └── cfg-simplify (Branch folding, dead block pruning, chain merging)
    │
    ├──► Verifier (src/core/verifier.ts)       ──► Dominance & phi edge checks
    ├──► RegAlloc (src/core/regalloc.ts)       ──► Chaitin-Briggs K-coloring
    ├──► Interpreter (src/core/interpreter.ts) ──► Step-traced SSA VM
    └──► Exporters (src/core/export.ts)        ──► Graphviz DOT / JSON / SVG
```

## Key Algorithms

### Dominators & Dominance Frontiers (`src/core/cfg.ts`)
Implements the Cooper–Harvey–Kennedy iterative dominator algorithm over reverse post-order (RPO). Natural loops are identified from back-edges `u -> h` where `h` dominates `u`, collecting the loop body via backward predecessor traversal.

### SSA Construction (`src/core/ssa.ts`)
Follows Cytron et al. (1991):
1. Unreachable blocks are pruned before analysis so Φ-nodes only reference live predecessors.
2. Iterated dominance frontiers determine minimal Φ placement for each assigned variable.
3. Dominator-tree DFS renaming assigns unique versioned names (`x.0`, `x.1`, ...) and populates successor Φ arguments.

### Sparse Conditional Constant Propagation (`src/passes/sccp.ts`)
Wegman & Zadeck (1991) lattice propagation over `(Top, Constant(n), Bottom)` using dual CFG and SSA worklists. Proves unreachable branches dead and propagates constants through Φ nodes simultaneously.

### Chaitin–Briggs Register Allocation (`src/core/regalloc.ts`)
1. Backward dataflow liveness accurately models parallel Φ semantics (a Φ operand `[pred: %v]` is live-out of `pred`, not live-in of the Φ block).
2. Copy-coalescing hints suppress interference edges between `copy` source and destination.
3. Simplify/optimistic-spill stack drives K-coloring; any uncolorable virtual register is reported in `spilled`.

### SSA Invariant Verifier (`src/core/verifier.ts`)
Checks after every optimization pass:
- Unique block labels and proper terminator placement.
- Φ-nodes appear only at the top of a block and match reachable predecessors exactly.
- Every SSA register has at most one definition.
- Every register use is dominated by its definition.
