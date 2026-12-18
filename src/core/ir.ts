export type IRBinOp =
  | "add"
  | "sub"
  | "mul"
  | "div"
  | "rem"
  | "shl"
  | "shr"
  | "and"
  | "or"
  | "xor"
  | "eq"
  | "ne"
  | "lt"
  | "le"
  | "gt"
  | "ge";

export type IRUnaryOp = "neg" | "not" | "bnot";

export type Operand =
  | { kind: "reg"; name: string }
  | { kind: "const"; value: number };

export interface PhiArg {
  block: string;
  value: Operand;
}

export type Instruction =
  | { id: number; op: "phi"; dest: string; args: PhiArg[] }
  | { id: number; op: "copy"; dest: string; src: Operand }
  | { id: number; op: "bin"; dest: string; binop: IRBinOp; left: Operand; right: Operand }
  | { id: number; op: "unary"; dest: string; unaryop: IRUnaryOp; operand: Operand }
  | { id: number; op: "call"; dest?: string; callee: string; args: Operand[]; hasSideEffects: boolean }
  | { id: number; op: "br"; target: string }
  | { id: number; op: "cbr"; cond: Operand; thenTarget: string; elseTarget: string }
  | { id: number; op: "ret"; value?: Operand };

export interface BasicBlock {
  label: string;
  instructions: Instruction[];
}

export interface IRFunction {
  name: string;
  params: string[];
  blocks: BasicBlock[];
  isSSA: boolean;
  nextInstId: number;
  nextTempId: number;
  nextBlockId: number;
}

export interface IRModule {
  functions: IRFunction[];
}

export function reg(name: string): Operand {
  return { kind: "reg", name };
}

export function cnst(value: number): Operand {
  return { kind: "const", value: value | 0 };
}

export function isTerminator(inst: Instruction): boolean {
  return inst.op === "br" || inst.op === "cbr" || inst.op === "ret";
}

export function getInstDest(inst: Instruction): string | undefined {
  if (
    inst.op === "phi" ||
    inst.op === "copy" ||
    inst.op === "bin" ||
    inst.op === "unary" ||
    inst.op === "call"
  ) {
    return inst.dest;
  }
  return undefined;
}

export function getInstUses(inst: Instruction): Operand[] {
  switch (inst.op) {
    case "phi":
      return inst.args.map((a) => a.value);
    case "copy":
      return [inst.src];
    case "bin":
      return [inst.left, inst.right];
    case "unary":
      return [inst.operand];
    case "call":
      return [...inst.args];
    case "cbr":
      return [inst.cond];
    case "ret":
      return inst.value ? [inst.value] : [];
    case "br":
      return [];
  }
}

export function getInstUseRegs(inst: Instruction): string[] {
  const res: string[] = [];
  for (const op of getInstUses(inst)) {
    if (op.kind === "reg") res.push(op.name);
  }
  return res;
}

export function replaceInstUses(
  inst: Instruction,
  fn: (op: Operand) => Operand,
): boolean {
  let changed = false;
  const apply = (op: Operand): Operand => {
    const next = fn(op);
    if (next.kind !== op.kind || (next.kind === "reg" && op.kind === "reg" && next.name !== op.name) || (next.kind === "const" && op.kind === "const" && next.value !== op.value)) {
      changed = true;
    }
    return next;
  };
  switch (inst.op) {
    case "phi":
      for (const a of inst.args) a.value = apply(a.value);
      break;
    case "copy":
      inst.src = apply(inst.src);
      break;
    case "bin":
      inst.left = apply(inst.left);
      inst.right = apply(inst.right);
      break;
    case "unary":
      inst.operand = apply(inst.operand);
      break;
    case "call":
      inst.args = inst.args.map(apply);
      break;
    case "cbr":
      inst.cond = apply(inst.cond);
      break;
    case "ret":
      if (inst.value) inst.value = apply(inst.value);
      break;
    case "br":
      break;
  }
  return changed;
}

export function getSuccessors(block: BasicBlock): string[] {
  const last = block.instructions[block.instructions.length - 1];
  if (!last) return [];
  if (last.op === "br") return [last.target];
  if (last.op === "cbr") {
    return last.thenTarget === last.elseTarget
      ? [last.thenTarget]
      : [last.thenTarget, last.elseTarget];
  }
  return [];
}

export function formatOperand(op: Operand): string {
  return op.kind === "reg" ? `%${op.name}` : `${op.value}`;
}

export function formatInstruction(inst: Instruction): string {
  switch (inst.op) {
    case "phi": {
      const args = inst.args.map((a) => `[ ${a.block}: ${formatOperand(a.value)} ]`).join(", ");
      return `%${inst.dest} = phi ${args}`;
    }
    case "copy":
      return `%${inst.dest} = copy ${formatOperand(inst.src)}`;
    case "bin":
      return `%${inst.dest} = ${inst.binop} ${formatOperand(inst.left)}, ${formatOperand(inst.right)}`;
    case "unary":
      return `%${inst.dest} = ${inst.unaryop} ${formatOperand(inst.operand)}`;
    case "call": {
      const args = inst.args.map(formatOperand).join(", ");
      const callStr = `call @${inst.callee}(${args})`;
      return inst.dest ? `%${inst.dest} = ${callStr}` : callStr;
    }
    case "br":
      return `br ${inst.target}`;
    case "cbr":
      return `cbr ${formatOperand(inst.cond)}, ${inst.thenTarget}, ${inst.elseTarget}`;
    case "ret":
      return inst.value ? `ret ${formatOperand(inst.value)}` : "ret";
  }
}

export function formatFunction(fn: IRFunction): string {
  const lines: string[] = [];
  const params = fn.params.map((p) => `%${p}`).join(", ");
  lines.push(`fn @${fn.name}(${params}) {`);
  for (const block of fn.blocks) {
    lines.push(`${block.label}:`);
    for (const inst of block.instructions) {
      lines.push(`  ${formatInstruction(inst)}`);
    }
  }
  lines.push("}");
  return lines.join("\n");
}

export function formatModule(mod: IRModule): string {
  return mod.functions.map(formatFunction).join("\n\n");
}

export function cloneOperand(op: Operand): Operand {
  return op.kind === "reg" ? { kind: "reg", name: op.name } : { kind: "const", value: op.value };
}

export function cloneInstruction(inst: Instruction): Instruction {
  switch (inst.op) {
    case "phi":
      return { id: inst.id, op: "phi", dest: inst.dest, args: inst.args.map((a) => ({ block: a.block, value: cloneOperand(a.value) })) };
    case "copy":
      return { id: inst.id, op: "copy", dest: inst.dest, src: cloneOperand(inst.src) };
    case "bin":
      return { id: inst.id, op: "bin", dest: inst.dest, binop: inst.binop, left: cloneOperand(inst.left), right: cloneOperand(inst.right) };
    case "unary":
      return { id: inst.id, op: "unary", dest: inst.dest, unaryop: inst.unaryop, operand: cloneOperand(inst.operand) };
    case "call":
      return {
        id: inst.id,
        op: "call",
        dest: inst.dest,
        callee: inst.callee,
        args: inst.args.map(cloneOperand),
        hasSideEffects: inst.hasSideEffects,
      };
    case "br":
      return { id: inst.id, op: "br", target: inst.target };
    case "cbr":
      return { id: inst.id, op: "cbr", cond: cloneOperand(inst.cond), thenTarget: inst.thenTarget, elseTarget: inst.elseTarget };
    case "ret":
      return { id: inst.id, op: "ret", value: inst.value ? cloneOperand(inst.value) : undefined };
  }
}

export function cloneFunction(fn: IRFunction): IRFunction {
  return {
    name: fn.name,
    params: [...fn.params],
    isSSA: fn.isSSA,
    nextInstId: fn.nextInstId,
    nextTempId: fn.nextTempId,
    nextBlockId: fn.nextBlockId,
    blocks: fn.blocks.map((b) => ({
      label: b.label,
      instructions: b.instructions.map(cloneInstruction),
    })),
  };
}

export function cloneModule(mod: IRModule): IRModule {
  return { functions: mod.functions.map(cloneFunction) };
}

export function countInstructions(mod: IRModule): number {
  let total = 0;
  for (const fn of mod.functions) {
    for (const b of fn.blocks) total += b.instructions.length;
  }
  return total;
}

export function countBlocks(mod: IRModule): number {
  let total = 0;
  for (const fn of mod.functions) total += fn.blocks.length;
  return total;
}

export function evalBinary(op: IRBinOp, l: number, r: number): number | undefined {
  const a = l | 0;
  const b = r | 0;
  switch (op) {
    case "add": return (a + b) | 0;
    case "sub": return (a - b) | 0;
    case "mul": return Math.imul(a, b);
    case "div": return b === 0 ? undefined : (a / b) | 0;
    case "rem": return b === 0 ? undefined : (a % b) | 0;
    case "shl": return a << (b & 31);
    case "shr": return a >> (b & 31);
    case "and": return a & b;
    case "or": return a | b;
    case "xor": return a ^ b;
    case "eq": return a === b ? 1 : 0;
    case "ne": return a !== b ? 1 : 0;
    case "lt": return a < b ? 1 : 0;
    case "le": return a <= b ? 1 : 0;
    case "gt": return a > b ? 1 : 0;
    case "ge": return a >= b ? 1 : 0;
  }
}

export function evalUnary(op: IRUnaryOp, v: number): number {
  const a = v | 0;
  switch (op) {
    case "neg": return (-a) | 0;
    case "not": return a === 0 ? 1 : 0;
    case "bnot": return ~a;
  }
}
