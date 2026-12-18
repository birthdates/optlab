import type {
  AssignStmt,
  BinaryOp,
  BlockStmt,
  Expr,
  FunctionDecl,
  IfStmt,
  LetStmt,
  Program,
  Stmt,
  UnaryOp,
} from "./ast.js";
import { tokenize } from "./lexer.js";
import { CompileError, type Token, type TokenKind } from "./tokens.js";

const BINARY_PRECEDENCE: Partial<Record<TokenKind, number>> = {
  OrOr: 1,
  AndAnd: 2,
  Pipe: 3,
  Caret: 4,
  Amp: 5,
  Eq: 6,
  Neq: 6,
  Lt: 7,
  Lte: 7,
  Gt: 7,
  Gte: 7,
  Shl: 8,
  Shr: 8,
  Plus: 9,
  Minus: 9,
  Star: 10,
  Slash: 10,
  Percent: 10,
};

const TOKEN_TO_BINOP: Partial<Record<TokenKind, BinaryOp>> = {
  OrOr: "||",
  AndAnd: "&&",
  Pipe: "|",
  Caret: "^",
  Amp: "&",
  Eq: "==",
  Neq: "!=",
  Lt: "<",
  Lte: "<=",
  Gt: ">",
  Gte: ">=",
  Shl: "<<",
  Shr: ">>",
  Plus: "+",
  Minus: "-",
  Star: "*",
  Slash: "/",
  Percent: "%",
};

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
  }

  private check(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private advance(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  private match(...kinds: TokenKind[]): Token | undefined {
    if (kinds.includes(this.peek().kind)) {
      return this.advance();
    }
    return undefined;
  }

  private expect(kind: TokenKind, message?: string): Token {
    if (this.check(kind)) return this.advance();
    const tok = this.peek();
    throw new CompileError(
      "parser",
      message ?? `Expected ${kind}, got ${tok.kind} ('${tok.lexeme}')`,
      tok.span.line,
      tok.span.column,
    );
  }

  parseProgram(): Program {
    const functions: FunctionDecl[] = [];
    while (!this.check("EOF")) {
      functions.push(this.parseFunction());
    }
    return { functions };
  }

  private parseFunction(): FunctionDecl {
    const fnTok = this.expect("Fn", "Expected 'fn' keyword at top level");
    const nameTok = this.expect("Ident", "Expected function name");
    this.expect("LParen", "Expected '(' after function name");
    const params: string[] = [];
    if (!this.check("RParen")) {
      do {
        params.push(this.expect("Ident", "Expected parameter name").lexeme);
      } while (this.match("Comma"));
    }
    this.expect("RParen", "Expected ')' after parameter list");
    const body = this.parseBlock();
    return {
      name: nameTok.lexeme,
      params,
      body,
      span: fnTok.span,
    };
  }

  private parseBlock(): BlockStmt {
    const lbrace = this.expect("LBrace", "Expected '{'");
    const stmts: Stmt[] = [];
    while (!this.check("RBrace") && !this.check("EOF")) {
      stmts.push(this.parseStmt());
    }
    this.expect("RBrace", "Expected '}'");
    return { kind: "Block", stmts, span: lbrace.span };
  }

  private parseStmt(): Stmt {
    const tok = this.peek();
    switch (tok.kind) {
      case "LBrace":
        return this.parseBlock();
      case "Let":
        return this.parseLetStmt();
      case "If":
        return this.parseIfStmt();
      case "While":
        return this.parseWhileStmt();
      case "For":
        return this.parseForStmt();
      case "Break":
        this.advance();
        this.expect("Semicolon", "Expected ';' after break");
        return { kind: "Break", span: tok.span };
      case "Continue":
        this.advance();
        this.expect("Semicolon", "Expected ';' after continue");
        return { kind: "Continue", span: tok.span };
      case "Return":
        return this.parseReturnStmt();
      case "Ident":
        if (this.peek(1).kind === "Assign") {
          const stmt = this.parseAssignStmt();
          this.expect("Semicolon", "Expected ';' after assignment");
          return stmt;
        }
        break;
    }

    const expr = this.parseExpr();
    this.expect("Semicolon", "Expected ';' after expression");
    return { kind: "Expr", expr, span: expr.span };
  }

  private parseLetStmt(): LetStmt {
    const letTok = this.expect("Let");
    const nameTok = this.expect("Ident", "Expected variable name");
    this.expect("Assign", "Expected '=' in variable declaration");
    const init = this.parseExpr();
    this.expect("Semicolon", "Expected ';' after variable declaration");
    return { kind: "Let", name: nameTok.lexeme, init, span: letTok.span };
  }

  private parseAssignStmt(): AssignStmt {
    const nameTok = this.expect("Ident");
    this.expect("Assign");
    const value = this.parseExpr();
    return { kind: "Assign", name: nameTok.lexeme, value, span: nameTok.span };
  }

  private parseIfStmt(): IfStmt {
    const ifTok = this.expect("If");
    this.expect("LParen", "Expected '(' after 'if'");
    const cond = this.parseExpr();
    this.expect("RParen", "Expected ')' after if condition");
    const thenBranch = this.parseBlock();
    let elseBranch: Stmt | undefined;
    if (this.match("Else")) {
      if (this.check("If")) {
        elseBranch = this.parseIfStmt();
      } else {
        elseBranch = this.parseBlock();
      }
    }
    return { kind: "If", cond, thenBranch, elseBranch, span: ifTok.span };
  }

  private parseWhileStmt(): Stmt {
    const tok = this.expect("While");
    this.expect("LParen", "Expected '(' after 'while'");
    const cond = this.parseExpr();
    this.expect("RParen", "Expected ')' after while condition");
    const body = this.parseBlock();
    return { kind: "While", cond, body, span: tok.span };
  }

  private parseForStmt(): Stmt {
    const tok = this.expect("For");
    this.expect("LParen", "Expected '(' after 'for'");

    let init: LetStmt | AssignStmt | undefined;
    if (this.check("Let")) {
      init = this.parseLetStmt();
    } else if (this.check("Ident") && this.peek(1).kind === "Assign") {
      init = this.parseAssignStmt();
      this.expect("Semicolon", "Expected ';' after for-loop initializer");
    } else {
      this.expect("Semicolon", "Expected ';' in for loop");
    }

    let cond: Expr | undefined;
    if (!this.check("Semicolon")) {
      cond = this.parseExpr();
    }
    this.expect("Semicolon", "Expected ';' after for-loop condition");

    let step: AssignStmt | Expr | undefined;
    if (!this.check("RParen")) {
      if (this.check("Ident") && this.peek(1).kind === "Assign") {
        step = this.parseAssignStmt();
      } else {
        step = this.parseExpr();
      }
    }
    this.expect("RParen", "Expected ')' after for-loop clauses");
    const body = this.parseBlock();
    return { kind: "For", init, cond, step, body, span: tok.span };
  }

  private parseReturnStmt(): Stmt {
    const tok = this.expect("Return");
    if (this.match("Semicolon")) {
      return { kind: "Return", span: tok.span };
    }
    const value = this.parseExpr();
    this.expect("Semicolon", "Expected ';' after return statement");
    return { kind: "Return", value, span: tok.span };
  }

  private parseExpr(): Expr {
    return this.parseTernary();
  }

  private parseTernary(): Expr {
    const cond = this.parseBinary(1);
    if (this.match("Question")) {
      const thenExpr = this.parseExpr();
      this.expect("Colon", "Expected ':' in ternary expression");
      const elseExpr = this.parseTernary();
      return {
        kind: "Ternary",
        cond,
        thenExpr,
        elseExpr,
        span: cond.span,
      };
    }
    return cond;
  }

  private parseBinary(minPrec: number): Expr {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      const prec = BINARY_PRECEDENCE[tok.kind];
      if (prec === undefined || prec < minPrec) break;
      this.advance();
      const op = TOKEN_TO_BINOP[tok.kind]!;
      const right = this.parseBinary(prec + 1);
      left = { kind: "Binary", op, left, right, span: left.span };
    }
    return left;
  }

  private parseUnary(): Expr {
    const tok = this.peek();
    if (tok.kind === "Minus" || tok.kind === "Bang" || tok.kind === "Tilde") {
      this.advance();
      const op = tok.lexeme as UnaryOp;
      const operand = this.parseUnary();
      return { kind: "Unary", op, operand, span: tok.span };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const tok = this.peek();
    if (tok.kind === "Int" || tok.kind === "True" || tok.kind === "False") {
      this.advance();
      return { kind: "Int", value: tok.value ?? 0, span: tok.span };
    }
    if (tok.kind === "Ident") {
      this.advance();
      if (this.match("LParen")) {
        const args: Expr[] = [];
        if (!this.check("RParen")) {
          do {
            args.push(this.parseExpr());
          } while (this.match("Comma"));
        }
        this.expect("RParen", "Expected ')' after call arguments");
        return { kind: "Call", callee: tok.lexeme, args, span: tok.span };
      }
      return { kind: "Var", name: tok.lexeme, span: tok.span };
    }
    if (this.match("LParen")) {
      const expr = this.parseExpr();
      this.expect("RParen", "Expected ')'");
      return expr;
    }
    throw new CompileError(
      "parser",
      `Unexpected token ${tok.kind} ('${tok.lexeme}') in expression`,
      tok.span.line,
      tok.span.column,
    );
  }
}

export function parse(source: string): Program {
  const tokens = tokenize(source);
  return new Parser(tokens).parseProgram();
}
