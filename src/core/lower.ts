import type {
  BinaryOp,
  BlockStmt,
  Expr,
  FunctionDecl,
  Program,
  Stmt,
  UnaryOp,
} from "./ast.js";
import {
  cnst,
  isTerminator,
  reg,
  type BasicBlock,
  type IRBinOp,
  type IRFunction,
  type IRModule,
  type IRUnaryOp,
  type Instruction,
  type Operand,
} from "./ir.js";
import { CompileError } from "./tokens.js";

const BINOP_MAP: Record<Exclude<BinaryOp, "&&" | "||">, IRBinOp> = {
  "+": "add",
  "-": "sub",
  "*": "mul",
  "/": "div",
  "%": "rem",
  "<<": "shl",
  ">>": "shr",
  "&": "and",
  "|": "or",
  "^": "xor",
  "==": "eq",
  "!=": "ne",
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
};

const UNARY_MAP: Record<UnaryOp, IRUnaryOp> = {
  "-": "neg",
  "!": "not",
  "~": "bnot",
};

interface LoopTargets {
  breakLabel: string;
  continueLabel: string;
}

class FunctionLowerer {
  private fn: IRFunction;
  private currentBlock!: BasicBlock;
  private loops: LoopTargets[] = [];
  private scopes: Map<string, string>[] = [];
  private varCounter = new Map<string, number>();

  constructor(decl: FunctionDecl) {
    this.fn = {
      name: decl.name,
      params: [...decl.params],
      blocks: [],
      isSSA: false,
      nextInstId: 1,
      nextTempId: 0,
      nextBlockId: 0,
    };

    const entry = this.newBlock("entry");
    this.switchTo(entry);
    this.pushScope();
    for (const p of decl.params) {
      this.scopes[this.scopes.length - 1].set(p, p);
    }

    this.lowerBlock(decl.body);
    if (!this.isCurrentTerminated()) {
      this.emit({ id: this.nextId(), op: "ret", value: cnst(0) });
    }
    this.popScope();
  }

  getFunction(): IRFunction {
    return this.fn;
  }

  private nextId(): number {
    return this.fn.nextInstId++;
  }

  private newTemp(): string {
    return `t${this.fn.nextTempId++}`;
  }

  private newBlock(prefix: string): BasicBlock {
    const label = prefix === "entry" ? "entry" : `${prefix}.${this.fn.nextBlockId++}`;
    const block: BasicBlock = { label, instructions: [] };
    this.fn.blocks.push(block);
    return block;
  }

  private switchTo(block: BasicBlock): void {
    this.currentBlock = block;
  }

  private isCurrentTerminated(): boolean {
    const insts = this.currentBlock.instructions;
    return insts.length > 0 && isTerminator(insts[insts.length - 1]);
  }

  private emit(inst: Instruction): void {
    if (!this.isCurrentTerminated()) {
      this.currentBlock.instructions.push(inst);
    }
  }

  private pushScope(): void {
    this.scopes.push(new Map());
  }

  private popScope(): void {
    this.scopes.pop();
  }

  private declareVar(name: string): string {
    const count = (this.varCounter.get(name) ?? 0) + 1;
    this.varCounter.set(name, count);
    const unique = count === 1 ? name : `${name}_s${count}`;
    this.scopes[this.scopes.length - 1].set(name, unique);
    return unique;
  }

  private lookupVar(name: string, line: number, col: number): string {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const found = this.scopes[i].get(name);
      if (found) return found;
    }
    throw new CompileError("lower", `Undefined variable '${name}'`, line, col);
  }

  private lowerBlock(block: BlockStmt): void {
    this.pushScope();
    for (const stmt of block.stmts) {
      if (this.isCurrentTerminated()) break;
      this.lowerStmt(stmt);
    }
    this.popScope();
  }

  private lowerStmt(stmt: Stmt): void {
    switch (stmt.kind) {
      case "Block":
        this.lowerBlock(stmt);
        return;

      case "Let": {
        const val = this.lowerExpr(stmt.init);
        const dest = this.declareVar(stmt.name);
        this.emit({ id: this.nextId(), op: "copy", dest, src: val });
        return;
      }

      case "Assign": {
        const val = this.lowerExpr(stmt.value);
        const dest = this.lookupVar(stmt.name, stmt.span.line, stmt.span.column);
        this.emit({ id: this.nextId(), op: "copy", dest, src: val });
        return;
      }

      case "If": {
        const cond = this.lowerExpr(stmt.cond);
        const thenBB = this.newBlock("if.then");
        const elseBB = stmt.elseBranch ? this.newBlock("if.else") : undefined;
        const mergeBB = this.newBlock("if.end");

        this.emit({
          id: this.nextId(),
          op: "cbr",
          cond,
          thenTarget: thenBB.label,
          elseTarget: (elseBB ?? mergeBB).label,
        });

        this.switchTo(thenBB);
        this.lowerBlock(stmt.thenBranch);
        if (!this.isCurrentTerminated()) {
          this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });
        }

        if (elseBB && stmt.elseBranch) {
          this.switchTo(elseBB);
          this.lowerStmt(stmt.elseBranch);
          if (!this.isCurrentTerminated()) {
            this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });
          }
        }

        this.switchTo(mergeBB);
        return;
      }

      case "While": {
        const condBB = this.newBlock("while.cond");
        const bodyBB = this.newBlock("while.body");
        const exitBB = this.newBlock("while.exit");

        this.emit({ id: this.nextId(), op: "br", target: condBB.label });

        this.switchTo(condBB);
        const cond = this.lowerExpr(stmt.cond);
        this.emit({
          id: this.nextId(),
          op: "cbr",
          cond,
          thenTarget: bodyBB.label,
          elseTarget: exitBB.label,
        });

        this.loops.push({ breakLabel: exitBB.label, continueLabel: condBB.label });
        this.switchTo(bodyBB);
        this.lowerBlock(stmt.body);
        if (!this.isCurrentTerminated()) {
          this.emit({ id: this.nextId(), op: "br", target: condBB.label });
        }
        this.loops.pop();

        this.switchTo(exitBB);
        return;
      }

      case "For": {
        this.pushScope();
        if (stmt.init) this.lowerStmt(stmt.init);

        const condBB = this.newBlock("for.cond");
        const bodyBB = this.newBlock("for.body");
        const stepBB = this.newBlock("for.step");
        const exitBB = this.newBlock("for.exit");

        this.emit({ id: this.nextId(), op: "br", target: condBB.label });

        this.switchTo(condBB);
        const cond = stmt.cond ? this.lowerExpr(stmt.cond) : cnst(1);
        this.emit({
          id: this.nextId(),
          op: "cbr",
          cond,
          thenTarget: bodyBB.label,
          elseTarget: exitBB.label,
        });

        this.loops.push({ breakLabel: exitBB.label, continueLabel: stepBB.label });
        this.switchTo(bodyBB);
        this.lowerBlock(stmt.body);
        if (!this.isCurrentTerminated()) {
          this.emit({ id: this.nextId(), op: "br", target: stepBB.label });
        }
        this.loops.pop();

        this.switchTo(stepBB);
        if (stmt.step) {
          if (stmt.step.kind === "Assign") {
            this.lowerStmt(stmt.step);
          } else {
            this.lowerExpr(stmt.step);
          }
        }
        if (!this.isCurrentTerminated()) {
          this.emit({ id: this.nextId(), op: "br", target: condBB.label });
        }

        this.popScope();
        this.switchTo(exitBB);
        return;
      }

      case "Break": {
        const target = this.loops[this.loops.length - 1];
        if (!target) {
          throw new CompileError("lower", "'break' outside of loop", stmt.span.line, stmt.span.column);
        }
        this.emit({ id: this.nextId(), op: "br", target: target.breakLabel });
        return;
      }

      case "Continue": {
        const target = this.loops[this.loops.length - 1];
        if (!target) {
          throw new CompileError("lower", "'continue' outside of loop", stmt.span.line, stmt.span.column);
        }
        this.emit({ id: this.nextId(), op: "br", target: target.continueLabel });
        return;
      }

      case "Return": {
        const value = stmt.value ? this.lowerExpr(stmt.value) : undefined;
        this.emit({ id: this.nextId(), op: "ret", value });
        return;
      }

      case "Expr":
        this.lowerExpr(stmt.expr);
        return;
    }
  }

  private lowerExpr(expr: Expr): Operand {
    switch (expr.kind) {
      case "Int":
        return cnst(expr.value);

      case "Var":
        return reg(this.lookupVar(expr.name, expr.span.line, expr.span.column));

      case "Unary": {
        const operand = this.lowerExpr(expr.operand);
        const dest = this.newTemp();
        this.emit({
          id: this.nextId(),
          op: "unary",
          dest,
          unaryop: UNARY_MAP[expr.op],
          operand,
        });
        return reg(dest);
      }

      case "Binary": {
        // Short-circuit && and ||
        if (expr.op === "&&" || expr.op === "||") {
          const dest = this.newTemp();
          const left = this.lowerExpr(expr.left);
          const rhsBB = this.newBlock("sc.rhs");
          const shortBB = this.newBlock("sc.short");
          const mergeBB = this.newBlock("sc.end");

          if (expr.op === "&&") {
            this.emit({
              id: this.nextId(),
              op: "cbr",
              cond: left,
              thenTarget: rhsBB.label,
              elseTarget: shortBB.label,
            });
            this.switchTo(shortBB);
            this.emit({ id: this.nextId(), op: "copy", dest, src: cnst(0) });
            this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });
          } else {
            this.emit({
              id: this.nextId(),
              op: "cbr",
              cond: left,
              thenTarget: shortBB.label,
              elseTarget: rhsBB.label,
            });
            this.switchTo(shortBB);
            this.emit({ id: this.nextId(), op: "copy", dest, src: cnst(1) });
            this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });
          }

          this.switchTo(rhsBB);
          const right = this.lowerExpr(expr.right);
          const norm = this.newTemp();
          this.emit({
            id: this.nextId(),
            op: "bin",
            dest: norm,
            binop: "ne",
            left: right,
            right: cnst(0),
          });
          this.emit({ id: this.nextId(), op: "copy", dest, src: reg(norm) });
          this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });

          this.switchTo(mergeBB);
          return reg(dest);
        }

        const left = this.lowerExpr(expr.left);
        const right = this.lowerExpr(expr.right);
        const dest = this.newTemp();
        this.emit({
          id: this.nextId(),
          op: "bin",
          dest,
          binop: BINOP_MAP[expr.op],
          left,
          right,
        });
        return reg(dest);
      }

      case "Ternary": {
        const dest = this.newTemp();
        const cond = this.lowerExpr(expr.cond);
        const thenBB = this.newBlock("tern.then");
        const elseBB = this.newBlock("tern.else");
        const mergeBB = this.newBlock("tern.end");

        this.emit({
          id: this.nextId(),
          op: "cbr",
          cond,
          thenTarget: thenBB.label,
          elseTarget: elseBB.label,
        });

        this.switchTo(thenBB);
        const tv = this.lowerExpr(expr.thenExpr);
        this.emit({ id: this.nextId(), op: "copy", dest, src: tv });
        this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });

        this.switchTo(elseBB);
        const ev = this.lowerExpr(expr.elseExpr);
        this.emit({ id: this.nextId(), op: "copy", dest, src: ev });
        this.emit({ id: this.nextId(), op: "br", target: mergeBB.label });

        this.switchTo(mergeBB);
        return reg(dest);
      }

      case "Call": {
        const args = expr.args.map((a) => this.lowerExpr(a));
        const dest = this.newTemp();
        this.emit({
          id: this.nextId(),
          op: "call",
          dest,
          callee: expr.callee,
          args,
          hasSideEffects: true,
        });
        return reg(dest);
      }
    }
  }
}

export function lowerProgram(program: Program): IRModule {
  const functions = program.functions.map((fn) => new FunctionLowerer(fn).getFunction());
  return { functions };
}
