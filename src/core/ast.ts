import type { SourceSpan } from "./tokens.js";

export type BinaryOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "<<"
  | ">>"
  | "&"
  | "|"
  | "^"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "&&"
  | "||";

export type UnaryOp = "-" | "!" | "~";

export interface Program {
  functions: FunctionDecl[];
}

export interface FunctionDecl {
  name: string;
  params: string[];
  body: BlockStmt;
  span: SourceSpan;
}

export type Stmt =
  | BlockStmt
  | LetStmt
  | AssignStmt
  | IfStmt
  | WhileStmt
  | ForStmt
  | BreakStmt
  | ContinueStmt
  | ReturnStmt
  | ExprStmt;

export interface BlockStmt {
  kind: "Block";
  stmts: Stmt[];
  span: SourceSpan;
}

export interface LetStmt {
  kind: "Let";
  name: string;
  init: Expr;
  span: SourceSpan;
}

export interface AssignStmt {
  kind: "Assign";
  name: string;
  value: Expr;
  span: SourceSpan;
}

export interface IfStmt {
  kind: "If";
  cond: Expr;
  thenBranch: BlockStmt;
  elseBranch?: Stmt;
  span: SourceSpan;
}

export interface WhileStmt {
  kind: "While";
  cond: Expr;
  body: BlockStmt;
  span: SourceSpan;
}

export interface ForStmt {
  kind: "For";
  init?: LetStmt | AssignStmt;
  cond?: Expr;
  step?: AssignStmt | Expr;
  body: BlockStmt;
  span: SourceSpan;
}

export interface BreakStmt {
  kind: "Break";
  span: SourceSpan;
}

export interface ContinueStmt {
  kind: "Continue";
  span: SourceSpan;
}

export interface ReturnStmt {
  kind: "Return";
  value?: Expr;
  span: SourceSpan;
}

export interface ExprStmt {
  kind: "Expr";
  expr: Expr;
  span: SourceSpan;
}

export type Expr =
  | IntLit
  | VarExpr
  | UnaryExpr
  | BinaryExpr
  | TernaryExpr
  | CallExpr;

export interface IntLit {
  kind: "Int";
  value: number;
  span: SourceSpan;
}

export interface VarExpr {
  kind: "Var";
  name: string;
  span: SourceSpan;
}

export interface UnaryExpr {
  kind: "Unary";
  op: UnaryOp;
  operand: Expr;
  span: SourceSpan;
}

export interface BinaryExpr {
  kind: "Binary";
  op: BinaryOp;
  left: Expr;
  right: Expr;
  span: SourceSpan;
}

export interface TernaryExpr {
  kind: "Ternary";
  cond: Expr;
  thenExpr: Expr;
  elseExpr: Expr;
  span: SourceSpan;
}

export interface CallExpr {
  kind: "Call";
  callee: string;
  args: Expr[];
  span: SourceSpan;
}
