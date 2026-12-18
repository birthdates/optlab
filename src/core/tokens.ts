export interface SourceSpan {
  line: number;
  column: number;
  offset: number;
  length: number;
}

export type TokenKind =
  | "Fn"
  | "Let"
  | "If"
  | "Else"
  | "While"
  | "For"
  | "Break"
  | "Continue"
  | "Return"
  | "True"
  | "False"
  | "Ident"
  | "Int"
  | "LParen"
  | "RParen"
  | "LBrace"
  | "RBrace"
  | "Comma"
  | "Semicolon"
  | "Question"
  | "Colon"
  | "Assign"
  | "Plus"
  | "Minus"
  | "Star"
  | "Slash"
  | "Percent"
  | "Bang"
  | "Tilde"
  | "Amp"
  | "Pipe"
  | "Caret"
  | "AndAnd"
  | "OrOr"
  | "Eq"
  | "Neq"
  | "Lt"
  | "Lte"
  | "Gt"
  | "Gte"
  | "Shl"
  | "Shr"
  | "EOF";

export interface Token {
  kind: TokenKind;
  lexeme: string;
  value?: number;
  span: SourceSpan;
}

export class CompileError extends Error {
  public readonly line: number;
  public readonly column: number;
  public readonly phase: string;

  constructor(phase: string, message: string, line: number, column: number) {
    super(`[${phase}] ${message} (${line}:${column})`);
    this.name = "CompileError";
    this.phase = phase;
    this.line = line;
    this.column = column;
  }
}
