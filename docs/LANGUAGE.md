# OptLang Specification

OptLang is a compact, C-inspired integer language designed for exploring SSA construction, compiler optimizations, control flow graphs, and register allocation.

## Grammar Overview

```ebnf
Program   := Function*
Function  := "fn" Ident "(" ParamList? ")" Block
Block     := "{" Stmt* "}"
Stmt      := LetStmt | AssignStmt | IfStmt | WhileStmt | ForStmt
           | BreakStmt | ContinueStmt | ReturnStmt | ExprStmt | Block
LetStmt   := "let" Ident "=" Expr ";"
AssignStmt:= Ident "=" Expr ";"
IfStmt    := "if" "(" Expr ")" Block ("else" (IfStmt | Block))?
WhileStmt := "while" "(" Expr ")" Block
ForStmt   := "for" "(" (LetStmt | AssignStmt | ";") Expr? ";" (AssignStmt | Expr)? ")" Block
ReturnStmt:= "return" Expr? ";"
```

## Types & Literals
- All runtime values are 32-bit signed integers (`i32` semantics).
- Decimal literals: `0`, `42`, `1024`
- Hexadecimal literals: `0x10`, `0xFF`
- Binary literals: `0b1010`
- Booleans: `true` (`1`), `false` (`0`)

## Operators (lowest to highest precedence)
1. Ternary: `cond ? a : b`
2. Logical OR (short-circuit): `||`
3. Logical AND (short-circuit): `&&`
4. Bitwise OR: `|`
5. Bitwise XOR: `^`
6. Bitwise AND: `&`
7. Equality: `==`, `!=`
8. Relational: `<`, `<=`, `>`, `>=`
9. Shifts: `<<`, `>>`
10. Additive: `+`, `-`
11. Multiplicative: `*`, `/`, `%`
12. Unary: `-`, `!`, `~`

## Built-ins
- `print(expr, ...)`: Side-effecting call that appends integer values to the interpreter stdout buffer.
