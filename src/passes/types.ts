import type { IRFunction } from "../core/ir.js";

export interface PassStats {
  changed: boolean;
  transformations: number;
  notes: string[];
}

export interface OptimizationPass {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  run(fn: IRFunction): PassStats;
}
