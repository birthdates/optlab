import {
  cloneModule,
  countBlocks,
  countInstructions,
  type IRModule,
} from "../core/ir.js";
import { verifyModule, type VerificationResult } from "../core/verifier.js";
import type { OptimizationPass } from "./types.js";

export interface PassSnapshot {
  step: number;
  passId: string;
  passName: string;
  changed: boolean;
  transformations: number;
  instructionsBefore: number;
  instructionsAfter: number;
  blocksBefore: number;
  blocksAfter: number;
  durationMs: number;
  notes: string[];
  verification?: VerificationResult;
  module: IRModule;
}

export interface PipelineResult {
  initial: IRModule;
  final: IRModule;
  snapshots: PassSnapshot[];
  totalTransformations: number;
  initialInstructions: number;
  finalInstructions: number;
  initialBlocks: number;
  finalBlocks: number;
  instructionReductionPct: number;
  allVerified: boolean;
}

export interface PipelineOptions {
  verifyEach?: boolean;
  iterateToFixpoint?: boolean;
  maxIterations?: number;
}

export function runPipeline(
  input: IRModule,
  passes: OptimizationPass[],
  options: PipelineOptions = {},
): PipelineResult {
  const verifyEach = options.verifyEach ?? true;
  const iterate = options.iterateToFixpoint ?? false;
  const maxIterations = options.maxIterations ?? 4;

  const initial = cloneModule(input);
  const current = cloneModule(input);
  const snapshots: PassSnapshot[] = [];

  let totalTransformations = 0;
  let allVerified = true;
  let step = 0;

  const rounds = iterate ? maxIterations : 1;
  for (let round = 0; round < rounds; round++) {
    let roundChanged = false;
    for (const pass of passes) {
      const instBefore = countInstructions(current);
      const blkBefore = countBlocks(current);
      const t0 = performance.now();

      let passChanged = false;
      let passTrans = 0;
      const notes: string[] = [];

      for (const fn of current.functions) {
        const stats = pass.run(fn);
        if (stats.changed) passChanged = true;
        passTrans += stats.transformations;
        for (const n of stats.notes) {
          if (notes.length < 16) notes.push(`[${fn.name}] ${n}`);
        }
      }

      const durationMs = Math.max(0, performance.now() - t0);
      const instAfter = countInstructions(current);
      const blkAfter = countBlocks(current);

      let verification: VerificationResult | undefined;
      if (verifyEach) {
        verification = verifyModule(current);
        if (!verification.valid) allVerified = false;
      }

      if (passChanged) {
        roundChanged = true;
        totalTransformations += passTrans;
      }

      // Always record in single-pass mode, or record changed passes in fixpoint mode.
      if (!iterate || passChanged || round === 0) {
        snapshots.push({
          step: ++step,
          passId: pass.id,
          passName: pass.name,
          changed: passChanged,
          transformations: passTrans,
          instructionsBefore: instBefore,
          instructionsAfter: instAfter,
          blocksBefore: blkBefore,
          blocksAfter: blkAfter,
          durationMs,
          notes,
          verification,
          module: cloneModule(current),
        });
      }
    }
    if (!roundChanged) break;
  }

  const initialInstructions = countInstructions(initial);
  const finalInstructions = countInstructions(current);
  const initialBlocks = countBlocks(initial);
  const finalBlocks = countBlocks(current);
  const instructionReductionPct =
    initialInstructions > 0
      ? ((initialInstructions - finalInstructions) / initialInstructions) * 100
      : 0;

  return {
    initial,
    final: current,
    snapshots,
    totalTransformations,
    initialInstructions,
    finalInstructions,
    initialBlocks,
    finalBlocks,
    instructionReductionPct,
    allVerified,
  };
}
