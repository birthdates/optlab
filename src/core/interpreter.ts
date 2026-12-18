import {
  evalBinary,
  evalUnary,
  type BasicBlock,
  type IRFunction,
  type IRModule,
  type Operand,
} from "./ir.js";

export interface TraceEvent {
  step: number;
  function: string;
  block: string;
  instruction: string;
  dest?: string;
  value?: number;
}

export interface RunOptions {
  entry?: string;
  args?: number[];
  maxSteps?: number;
  recordTrace?: boolean;
  maxTraceEvents?: number;
}

export interface RunResult {
  returnValue: number;
  output: number[];
  steps: number;
  blockVisits: Record<string, number>;
  trace: TraceEvent[];
  finalEnv: Record<string, number>;
}

export function runModule(mod: IRModule, options: RunOptions = {}): RunResult {
  const entryName = options.entry ?? (mod.functions.some((f) => f.name === "main") ? "main" : mod.functions[0]?.name);
  if (!entryName) {
    throw new Error("Module has no functions to execute");
  }

  const fnMap = new Map<string, IRFunction>();
  const blockMaps = new Map<string, Map<string, BasicBlock>>();
  for (const fn of mod.functions) {
    fnMap.set(fn.name, fn);
    const bm = new Map<string, BasicBlock>();
    for (const b of fn.blocks) bm.set(b.label, b);
    blockMaps.set(fn.name, bm);
  }

  const maxSteps = options.maxSteps ?? 100_000;
  const recordTrace = options.recordTrace ?? false;
  const maxTraceEvents = options.maxTraceEvents ?? 400;

  let steps = 0;
  const output: number[] = [];
  const blockVisits: Record<string, number> = {};
  const trace: TraceEvent[] = [];
  let lastEnv: Record<string, number> = {};

  const execFunction = (name: string, args: number[]): number => {
    const fn = fnMap.get(name);
    if (!fn) {
      throw new Error(`Undefined function '${name}'`);
    }
    const bm = blockMaps.get(name)!;
    const env = new Map<string, number>();

    fn.params.forEach((p, idx) => {
      env.set(p, (args[idx] ?? 0) | 0);
    });

    const evalOp = (op: Operand): number => {
      if (op.kind === "const") return op.value | 0;
      return (env.get(op.name) ?? 0) | 0;
    };

    let current = fn.blocks[0];
    let prevLabel: string | undefined;

    while (current) {
      const visitKey = `${fn.name}:${current.label}`;
      blockVisits[visitKey] = (blockVisits[visitKey] ?? 0) + 1;

      // Evaluate all leading phi nodes simultaneously (parallel copy semantics).
      const phiUpdates: [string, number][] = [];
      let idx = 0;
      while (idx < current.instructions.length && current.instructions[idx].op === "phi") {
        const inst = current.instructions[idx];
        if (inst.op === "phi") {
          const match = inst.args.find((a) => a.block === prevLabel) ?? inst.args[0];
          const val = match ? evalOp(match.value) : 0;
          phiUpdates.push([inst.dest, val]);
          steps++;
          if (recordTrace && trace.length < maxTraceEvents) {
            trace.push({
              step: steps,
              function: fn.name,
              block: current.label,
              instruction: `%${inst.dest} = phi(...)`,
              dest: inst.dest,
              value: val,
            });
          }
        }
        idx++;
      }
      for (const [k, v] of phiUpdates) {
        env.set(k, v);
      }

      let jumped = false;
      for (; idx < current.instructions.length; idx++) {
        if (++steps > maxSteps) {
          throw new Error(`Execution exceeded step limit (${maxSteps})`);
        }
        const inst = current.instructions[idx];
        switch (inst.op) {
          case "phi":
            break;

          case "copy": {
            const val = evalOp(inst.src);
            env.set(inst.dest, val);
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `%${inst.dest} = copy`,
                dest: inst.dest,
                value: val,
              });
            }
            break;
          }

          case "bin": {
            const l = evalOp(inst.left);
            const r = evalOp(inst.right);
            const res = evalBinary(inst.binop, l, r);
            if (res === undefined) {
              throw new Error(`Division/remainder by zero in ${fn.name}:${current.label}`);
            }
            env.set(inst.dest, res);
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `%${inst.dest} = ${inst.binop} ${l}, ${r}`,
                dest: inst.dest,
                value: res,
              });
            }
            break;
          }

          case "unary": {
            const v = evalOp(inst.operand);
            const res = evalUnary(inst.unaryop, v);
            env.set(inst.dest, res);
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `%${inst.dest} = ${inst.unaryop} ${v}`,
                dest: inst.dest,
                value: res,
              });
            }
            break;
          }

          case "call": {
            const callArgs = inst.args.map(evalOp);
            let res = 0;
            if (inst.callee === "print") {
              for (const a of callArgs) output.push(a);
              res = callArgs[0] ?? 0;
            } else {
              res = execFunction(inst.callee, callArgs);
            }
            if (inst.dest) env.set(inst.dest, res);
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `call @${inst.callee}(${callArgs.join(", ")})`,
                dest: inst.dest,
                value: res,
              });
            }
            break;
          }

          case "br": {
            prevLabel = current.label;
            current = bm.get(inst.target)!;
            if (!current) throw new Error(`Missing branch target '${inst.target}'`);
            jumped = true;
            break;
          }

          case "cbr": {
            const cond = evalOp(inst.cond);
            const nextLabel = cond !== 0 ? inst.thenTarget : inst.elseTarget;
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `cbr ${cond} -> ${nextLabel}`,
              });
            }
            prevLabel = current.label;
            current = bm.get(nextLabel)!;
            if (!current) throw new Error(`Missing branch target '${nextLabel}'`);
            jumped = true;
            break;
          }

          case "ret": {
            const rv = inst.value ? evalOp(inst.value) : 0;
            if (recordTrace && trace.length < maxTraceEvents) {
              trace.push({
                step: steps,
                function: fn.name,
                block: current.label,
                instruction: `ret ${rv}`,
                value: rv,
              });
            }
            if (name === entryName) {
              lastEnv = Object.fromEntries(env.entries());
            }
            return rv;
          }
        }
        if (jumped) break;
      }

      if (!jumped) break;
    }

    lastEnv = Object.fromEntries(env.entries());
    return 0;
  };

  const returnValue = execFunction(entryName, options.args ?? []);
  return {
    returnValue,
    output,
    steps,
    blockVisits,
    trace,
    finalEnv: lastEnv,
  };
}
