import { CompileError, type Token, type TokenKind } from "./tokens.js";

const KEYWORDS: Record<string, TokenKind> = {
  fn: "Fn",
  let: "Let",
  if: "If",
  else: "Else",
  while: "While",
  for: "For",
  break: "Break",
  continue: "Continue",
  return: "Return",
  true: "True",
  false: "False",
};

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isHexDigit(ch: string): boolean {
  return (
    (ch >= "0" && ch <= "9") ||
    (ch >= "a" && ch <= "f") ||
    (ch >= "A" && ch <= "F")
  );
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = source.length;

  const peek = (offset = 0): string => source[i + offset] ?? "";

  const advance = (): string => {
    const ch = source[i++];
    if (ch === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  const push = (
    kind: TokenKind,
    lexeme: string,
    startLine: number,
    startCol: number,
    startOffset: number,
    value?: number,
  ): void => {
    tokens.push({
      kind,
      lexeme,
      value,
      span: {
        line: startLine,
        column: startCol,
        offset: startOffset,
        length: lexeme.length,
      },
    });
  };

  while (i < n) {
    const ch = peek();

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance();
      continue;
    }

    // Line comment
    if (ch === "/" && peek(1) === "/") {
      while (i < n && peek() !== "\n") advance();
      continue;
    }

    // Block comment
    if (ch === "/" && peek(1) === "*") {
      const sl = line;
      const sc = col;
      advance();
      advance();
      let closed = false;
      while (i < n) {
        if (peek() === "*" && peek(1) === "/") {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        throw new CompileError("lexer", "Unterminated block comment", sl, sc);
      }
      continue;
    }

    const startOffset = i;
    const startLine = line;
    const startCol = col;

    // Numbers (decimal, 0x hex, 0b binary)
    if (isDigit(ch)) {
      let lexeme = "";
      let value = 0;
      if (ch === "0" && (peek(1) === "x" || peek(1) === "X")) {
        lexeme += advance() + advance();
        let digits = "";
        while (isHexDigit(peek())) digits += advance();
        if (digits.length === 0) {
          throw new CompileError("lexer", "Invalid hexadecimal literal", startLine, startCol);
        }
        lexeme += digits;
        value = parseInt(digits, 16) | 0;
      } else if (ch === "0" && (peek(1) === "b" || peek(1) === "B")) {
        lexeme += advance() + advance();
        let digits = "";
        while (peek() === "0" || peek() === "1") digits += advance();
        if (digits.length === 0) {
          throw new CompileError("lexer", "Invalid binary literal", startLine, startCol);
        }
        lexeme += digits;
        value = parseInt(digits, 2) | 0;
      } else {
        while (isDigit(peek())) lexeme += advance();
        value = parseInt(lexeme, 10) | 0;
      }
      push("Int", lexeme, startLine, startCol, startOffset, value);
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      let lexeme = "";
      while (isIdentPart(peek())) lexeme += advance();
      const kw = KEYWORDS[lexeme];
      if (kw === "True") {
        push(kw, lexeme, startLine, startCol, startOffset, 1);
      } else if (kw === "False") {
        push(kw, lexeme, startLine, startCol, startOffset, 0);
      } else if (kw) {
        push(kw, lexeme, startLine, startCol, startOffset);
      } else {
        push("Ident", lexeme, startLine, startCol, startOffset);
      }
      continue;
    }

    // Two-character operators
    const two = ch + peek(1);
    const twoMap: Record<string, TokenKind> = {
      "==": "Eq",
      "!=": "Neq",
      "<=": "Lte",
      ">=": "Gte",
      "<<": "Shl",
      ">>": "Shr",
      "&&": "AndAnd",
      "||": "OrOr",
    };
    if (two in twoMap) {
      advance();
      advance();
      push(twoMap[two], two, startLine, startCol, startOffset);
      continue;
    }

    // Single-character punctuation & operators
    const oneMap: Record<string, TokenKind> = {
      "(": "LParen",
      ")": "RParen",
      "{": "LBrace",
      "}": "RBrace",
      ",": "Comma",
      ";": "Semicolon",
      "?": "Question",
      ":": "Colon",
      "=": "Assign",
      "+": "Plus",
      "-": "Minus",
      "*": "Star",
      "/": "Slash",
      "%": "Percent",
      "!": "Bang",
      "~": "Tilde",
      "&": "Amp",
      "|": "Pipe",
      "^": "Caret",
      "<": "Lt",
      ">": "Gt",
    };
    if (ch in oneMap) {
      advance();
      push(oneMap[ch], ch, startLine, startCol, startOffset);
      continue;
    }

    throw new CompileError("lexer", `Unexpected character '${ch}'`, startLine, startCol);
  }

  tokens.push({
    kind: "EOF",
    lexeme: "",
    span: { line, column: col, offset: i, length: 0 },
  });
  return tokens;
}
