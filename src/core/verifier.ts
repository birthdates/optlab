import { buildCFG, dominates } from "./cfg.js";
import {
  getInstDest,
  getInstUseRegs,
  isTerminator,
  type IRFunction,
  type IRModule,
} from "./ir.js";

export interface VerificationError {
  function: string;
  block?: string;
  message: string;
}

export interface VerificationResult {
  valid: boolean;
  errors: VerificationError[];
}

export function verifyFunction(fn: IRFunction): VerificationResult {
  const errors: VerificationError[] = [];
  const push = (message: string, block?: string): void => {
    errors.push({ function: fn.name, block, message });
  };

  if (fn.blocks.length === 0) {
    push("Function has no basic blocks");
    return { valid: false, errors };
  }

  const labelSet = new Set<string>();
  for (const b of fn.blocks) {
    if (labelSet.has(b.label)) {
      push(`Duplicate block label '${b.label}'`, b.label);
    }
    labelSet.add(b.label);
  }

  // Check terminators and phi placement.
  for (const b of fn.blocks) {
    if (b.instructions.length === 0) {
      push("Empty basic block (missing terminator)", b.label);
      continue;
    }

    let seenNonPhi = false;
    for (let i = 0; i < b.instructions.length; i++) {
      const inst = b.instructions[i];
      if (inst.op === "phi") {
        if (seenNonPhi) {
          push(`Phi node for %${inst.dest} appears after non-phi instruction`, b.label);
        }
      } else {
        seenNonPhi = true;
      }

      if (isTerminator(inst) && i !== b.instructions.length - 1) {
        push(`Terminator '${inst.op}' is not the last instruction in block`, b.label);
      }

      if (inst.op === "br" && !labelSet.has(inst.target)) {
        push(`Branch target '${inst.target}' does not exist`, b.label);
      }
      if (inst.op === "cbr") {
        if (!labelSet.has(inst.thenTarget)) {
          push(`Conditional branch then-target '${inst.thenTarget}' does not exist`, b.label);
        }
        if (!labelSet.has(inst.elseTarget)) {
          push(`Conditional branch else-target '${inst.elseTarget}' does not exist`, b.label);
        }
      }
    }

    const last = b.instructions[b.instructions.length - 1];
    if (!isTerminator(last)) {
      push("Block does not end with a terminator instruction", b.label);
    }
  }

  if (fn.isSSA) {
    const cfg = buildCFG(fn);
    const defBlock = new Map<string, string>();
    const defPos = new Map<string, number>();

    for (const p of fn.params) {
      if (defBlock.has(p)) {
        push(`Duplicate SSA definition of parameter %${p}`);
      }
      defBlock.set(p, cfg.entry);
      defPos.set(p, -1);
    }

    for (const b of fn.blocks) {
      if (!cfg.reachable.has(b.label)) continue;
      for (let i = 0; i < b.instructions.length; i++) {
        const dest = getInstDest(b.instructions[i]);
        if (dest) {
          if (defBlock.has(dest)) {
            push(`SSA violation: %${dest} is defined more than once`, b.label);
          } else {
            defBlock.set(dest, b.label);
            defPos.set(dest, i);
          }
        }
      }
    }

    // Verify phi predecessors and dominance of all uses.
    for (const label of cfg.rpo) {
      const b = cfg.blockMap.get(label)!;
      const preds = new Set((cfg.preds.get(label) ?? []).filter((p) => cfg.reachable.has(p)));

      for (let i = 0; i < b.instructions.length; i++) {
        const inst = b.instructions[i];
        if (inst.op === "phi") {
          const seen = new Set<string>();
          for (const arg of inst.args) {
            if (!preds.has(arg.block)) {
              push(`Phi %${inst.dest} references non-predecessor '${arg.block}'`, label);
            }
            if (seen.has(arg.block)) {
              push(`Phi %${inst.dest} has duplicate predecessor '${arg.block}'`, label);
            }
            seen.add(arg.block);
            if (arg.value.kind === "reg") {
              const db = defBlock.get(arg.value.name);
              if (!db) {
                push(`Phi %${inst.dest} uses undefined register %${arg.value.name}`, label);
              } else if (!dominates(cfg, db, arg.block)) {
                push(
                  `SSA dominance violation: def of %${arg.value.name} in ${db} does not dominate phi pred ${arg.block}`,
                  label,
                );
              }
            }
          }
          for (const p of preds) {
            if (!seen.has(p)) {
              push(`Phi %${inst.dest} is missing incoming edge from predecessor '${p}'`, label);
            }
          }
          continue;
        }

        for (const r of getInstUseRegs(inst)) {
          const db = defBlock.get(r);
          if (!db) {
            push(`Instruction uses undefined register %${r}`, label);
            continue;
          }
          if (db === label) {
            const dp = defPos.get(r) ?? -1;
            if (dp >= i) {
              push(`SSA use-before-def: %${r} used at #${i} before def at #${dp}`, label);
            }
          } else if (!dominates(cfg, db, label)) {
            push(`SSA dominance violation: %${r} defined in ${db} does not dominate use in ${label}`, label);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function verifyModule(mod: IRModule): VerificationResult {
  const allErrors: VerificationError[] = [];
  for (const fn of mod.functions) {
    const res = verifyFunction(fn);
    allErrors.push(...res.errors);
  }
  return { valid: allErrors.length === 0, errors: allErrors };
}
