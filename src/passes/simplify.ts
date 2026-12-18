import {
  cnst,
  evalBinary,
  evalUnary,
  type IRFunction,
  type Instruction,
  type Operand,
} from "../core/ir.js";
import type { OptimizationPass, PassStats } from "./types.js";

function isPowerOfTwo(n: number): number | undefined {
  if (n <= 0) return undefined;
  if ((n & (n - 1)) === 0) {
    return Math.log2(n) | 0;
  }
  return undefined;
}

function sameOperand(a: Operand, b: Operand): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "const" && b.kind === "const") return a.value === b.value;
  if (a.kind === "reg" && b.kind === "reg") return a.name === b.name;
  return false;
}

function simplifyInst(inst: Instruction): { next: Instruction; note?: string } | undefined {
  if (inst.op === "unary" && inst.operand.kind === "const") {
    const val = evalUnary(inst.unaryop, inst.operand.value);
    return {
      next: { id: inst.id, op: "copy", dest: inst.dest, src: cnst(val) },
      note: `fold ${inst.unaryop} ${inst.operand.value} -> ${val}`,
    };
  }

  if (inst.op !== "bin") return undefined;

  const { left, right, binop, dest, id } = inst;

  // Constant folding.
  if (left.kind === "const" && right.kind === "const") {
    const val = evalBinary(binop, left.value, right.value);
    if (val !== undefined) {
      return {
        next: { id, op: "copy", dest, src: cnst(val) },
        note: `fold ${binop} ${left.value}, ${right.value} -> ${val}`,
      };
    }
    return undefined;
  }

  // Self-identities: x - x = 0, x ^ x = 0, x & x = x, x | x = x, x == x = 1, etc.
  if (sameOperand(left, right)) {
    switch (binop) {
      case "sub":
      case "xor":
      case "ne":
      case "lt":
      case "gt":
        return { next: { id, op: "copy", dest, src: cnst(0) }, note: `identity ${binop} x, x -> 0` };
      case "eq":
      case "le":
      case "ge":
        return { next: { id, op: "copy", dest, src: cnst(1) }, note: `identity ${binop} x, x -> 1` };
      case "and":
      case "or":
        return { next: { id, op: "copy", dest, src: left }, note: `identity ${binop} x, x -> x` };
    }
  }

  // Algebraic identities with constant on right.
  if (right.kind === "const") {
    const r = right.value;
    switch (binop) {
      case "add":
      case "sub":
      case "or":
      case "xor":
      case "shl":
      case "shr":
        if (r === 0) {
          return { next: { id, op: "copy", dest, src: left }, note: `identity ${binop} x, 0 -> x` };
        }
        break;
      case "mul":
        if (r === 0) return { next: { id, op: "copy", dest, src: cnst(0) }, note: "x * 0 -> 0" };
        if (r === 1) return { next: { id, op: "copy", dest, src: left }, note: "x * 1 -> x" };
        if (r === -1) return { next: { id, op: "unary", dest, unaryop: "neg", operand: left }, note: "x * -1 -> -x" };
        {
          const shift = isPowerOfTwo(r);
          if (shift !== undefined && shift > 0) {
            return {
              next: { id, op: "bin", dest, binop: "shl", left, right: cnst(shift) },
              note: `strength reduce x * ${r} -> x << ${shift}`,
            };
          }
        }
        break;
      case "div":
        if (r === 1) return { next: { id, op: "copy", dest, src: left }, note: "x / 1 -> x" };
        if (r === -1) return { next: { id, op: "unary", dest, unaryop: "neg", operand: left }, note: "x / -1 -> -x" };
        break;
      case "rem":
        if (r === 1 || r === -1) {
          return { next: { id, op: "copy", dest, src: cnst(0) }, note: `x % ${r} -> 0` };
        }
        break;
      case "and":
        if (r === 0) return { next: { id, op: "copy", dest, src: cnst(0) }, note: "x & 0 -> 0" };
        if (r === -1) return { next: { id, op: "copy", dest, src: left }, note: "x & -1 -> x" };
        break;
    }
  }

  // Algebraic identities with constant on left (commutative ops).
  if (left.kind === "const") {
    const l = left.value;
    switch (binop) {
      case "add":
      case "or":
      case "xor":
        if (l === 0) return { next: { id, op: "copy", dest, src: right }, note: `identity ${binop} 0, x -> x` };
        break;
      case "mul":
        if (l === 0) return { next: { id, op: "copy", dest, src: cnst(0) }, note: "0 * x -> 0" };
        if (l === 1) return { next: { id, op: "copy", dest, src: right }, note: "1 * x -> x" };
        if (l === -1) return { next: { id, op: "unary", dest, unaryop: "neg", operand: right }, note: "-1 * x -> -x" };
        {
          const shift = isPowerOfTwo(l);
          if (shift !== undefined && shift > 0) {
            return {
              next: { id, op: "bin", dest, binop: "shl", left: right, right: cnst(shift) },
              note: `strength reduce ${l} * x -> x << ${shift}`,
            };
          }
        }
        break;
      case "and":
        if (l === 0) return { next: { id, op: "copy", dest, src: cnst(0) }, note: "0 & x -> 0" };
        if (l === -1) return { next: { id, op: "copy", dest, src: right }, note: "-1 & x -> x" };
        break;
      case "sub":
        if (l === 0) return { next: { id, op: "unary", dest, unaryop: "neg", operand: right }, note: "0 - x -> -x" };
        break;
    }
  }

  return undefined;
}

export const simplifyPass: OptimizationPass = {
  id: "simplify",
  name: "Algebraic Simplify & Strength Reduction",
  description: "Folds constant expressions, applies algebraic identities (x+0, x*1, x-x), and replaces power-of-two multiplies with shifts.",
  run(fn: IRFunction): PassStats {
    let transformations = 0;
    const notes: string[] = [];

    for (const block of fn.blocks) {
      for (let i = 0; i < block.instructions.length; i++) {
        const res = simplifyInst(block.instructions[i]);
        if (res) {
          block.instructions[i] = res.next;
          transformations++;
          if (res.note && notes.length < 12) notes.push(res.note);
        }
      }
    }

    return { changed: transformations > 0, transformations, notes };
  },
};
