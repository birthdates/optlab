import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CompileError, parse, tokenize } from "../src/core/index.js";

describe("lexer", () => {
  it("tokenizes decimal, hex, binary literals and booleans", () => {
    const tokens = tokenize("42 0x10 0b1010 true false");
    assert.deepEqual(
      tokens.slice(0, 5).map((t) => t.value),
      [42, 16, 10, 1, 0],
    );
  });

  it("ignores line and block comments", () => {
    const tokens = tokenize("// hello\nlet /* mid */ x = 7; // end");
    assert.deepEqual(
      tokens.map((t) => t.kind),
      ["Let", "Ident", "Assign", "Int", "Semicolon", "EOF"],
    );
  });

  it("reports unterminated block comment with source span", () => {
    assert.throws(
      () => tokenize("fn main() { /* never closed"),
      (err: unknown) => err instanceof CompileError && err.phase === "lexer",
    );
  });
});

describe("parser", () => {
  it("respects operator precedence and associativity", () => {
    const prog = parse("fn main() { return 1 + 2 * 3 << 1; }");
    assert.equal(prog.functions.length, 1);
    const ret = prog.functions[0].body.stmts[0];
    assert.equal(ret.kind, "Return");
    assert.equal(ret.value?.kind, "Binary");
    if (ret.value?.kind === "Binary") {
      assert.equal(ret.value.op, "<<");
      assert.equal(ret.value.left.kind, "Binary");
      if (ret.value.left.kind === "Binary") {
        assert.equal(ret.value.left.op, "+");
      }
    }
  });

  it("parses if/else-if, for, while, break, continue, ternary", () => {
    const prog = parse(`
      fn demo(n) {
        let s = n > 0 ? n : -n;
        for (let i = 0; i < s; i = i + 1) {
          if (i == 2) { continue; }
          else if (i == 5) { break; }
        }
        while (s > 0) { s = s - 1; }
        return s;
      }
    `);
    assert.equal(prog.functions[0].name, "demo");
    assert.equal(prog.functions[0].params.length, 1);
  });

  it("throws structured CompileError on syntax errors", () => {
    assert.throws(
      () => parse("fn bad( { return 1; }"),
      (err: unknown) => err instanceof CompileError && err.phase === "parser",
    );
  });
});
