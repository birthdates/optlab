import { cfgSimplifyPass } from "./cfg_simplify.js";
import { copyPropPass } from "./copyprop.js";
import { dcePass } from "./dce.js";
import { gvnPass } from "./gvn.js";
import { licmPass } from "./licm.js";
import { sccpPass } from "./sccp.js";
import { simplifyPass } from "./simplify.js";
import type { OptimizationPass } from "./types.js";

export * from "./types.js";
export * from "./pipeline.js";
export {
  simplifyPass,
  sccpPass,
  copyPropPass,
  gvnPass,
  licmPass,
  dcePass,
  cfgSimplifyPass,
};

export const ALL_PASSES: OptimizationPass[] = [
  sccpPass,
  simplifyPass,
  copyPropPass,
  gvnPass,
  licmPass,
  dcePass,
  cfgSimplifyPass,
];

export const PASS_REGISTRY = new Map<string, OptimizationPass>(
  ALL_PASSES.map((p) => [p.id, p]),
);

export type OptLevel = "O0" | "O1" | "O2" | "O3";

export function getPresetPasses(level: OptLevel): OptimizationPass[] {
  switch (level) {
    case "O0":
      return [];
    case "O1":
      return [simplifyPass, copyPropPass, dcePass, cfgSimplifyPass];
    case "O2":
      return [
        sccpPass,
        simplifyPass,
        copyPropPass,
        gvnPass,
        dcePass,
        cfgSimplifyPass,
      ];
    case "O3":
      return [
        sccpPass,
        simplifyPass,
        copyPropPass,
        gvnPass,
        licmPass,
        simplifyPass,
        copyPropPass,
        dcePass,
        cfgSimplifyPass,
      ];
  }
}
