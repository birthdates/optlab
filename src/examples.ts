export interface ExampleProgram {
  id: string;
  title: string;
  description: string;
  entry: string;
  args: number[];
  source: string;
}

export const EXAMPLES: ExampleProgram[] = [
  {
    id: "licm-math",
    title: "Loop-Invariant Hoisting & Strength Reduction",
    description: "Hoists loop-invariant expressions into a preheader and reduces x * 8 to x << 3.",
    entry: "main",
    args: [10, 3, 5],
    source: `// Loop-Invariant Code Motion + Strength Reduction showcase
fn main(n, a, b) {
  let sum = 0;
  for (let i = 0; i < n; i = i + 1) {
    // Both invariant computations hoist out of the loop!
    let invariant = (a * 8) + (b * 4) + (a - a);
    let redundant = (b * 4) + (a * 8);
    sum = sum + i + invariant + (redundant - invariant);
  }
  return sum;
}`,
  },
  {
    id: "constant-branch",
    title: "SCCP Dead Branch Elimination",
    description: "Sparse Conditional Constant Propagation folds branches and eliminates unreachable CFG paths.",
    entry: "main",
    args: [],
    source: `// SCCP proves the branch condition is constant at compile time
fn main() {
  let debug = false;
  let base = 6 * 7;
  let bonus = 0;
  if (debug) {
    // Unreachable branch pruned entirely by SCCP
    bonus = 999 * base;
    print(bonus);
  } else {
    bonus = base * 2 + 0;
  }
  let dead = 12345 ^ 12345;
  return base + bonus + dead;
}`,
  },
  {
    id: "gvn-cse",
    title: "Global Value Numbering (GVN/CSE)",
    description: "Eliminates redundant and commutative subexpressions across dominated basic blocks.",
    entry: "main",
    args: [7, 11],
    source: `// Commutative CSE across CFG diamond
fn main(x, y) {
  let p = (x + y) * (x - y);
  let q = (y + x) * (x - y); // Same as p by commutativity!
  let res = 0;
  if (x < y) {
    let r = (x + y) * (x - y); // Dominated duplicate -> reuses p
    res = p + q + r;
  } else {
    res = p - q + 42;
  }
  return res;
}`,
  },
  {
    id: "gcd",
    title: "Euclidean GCD",
    description: "Classic while-loop with clean SSA phi nodes and natural loop detection.",
    entry: "gcd",
    args: [48, 18],
    source: `// Classic Euclidean Greatest Common Divisor
fn gcd(a, b) {
  while (b != 0) {
    let t = b;
    b = a % b;
    a = t;
  }
  return a;
}

fn main() {
  return gcd(48, 18);
}`,
  },
  {
    id: "fibonacci",
    title: "Iterative Fibonacci",
    description: "Loop with multiple carried phi variables ideal for register allocation inspection.",
    entry: "fib",
    args: [12],
    source: `// Iterative Fibonacci with print trace
fn fib(n) {
  let a = 0;
  let b = 1;
  for (let i = 0; i < n; i = i + 1) {
    let next = a + b;
    a = b;
    b = next;
  }
  return a;
}

fn main() {
  let val = fib(12);
  print(val);
  return val;
}`,
  },
  {
    id: "reg-pressure",
    title: "Register Pressure & Spilling",
    description: "Creates high simultaneous live ranges to exercise Chaitin-Briggs graph coloring.",
    entry: "stress",
    args: [2, 3, 5, 7],
    source: `// High live-range pressure for Chaitin-Briggs K-coloring
fn stress(a, b, c, d) {
  let v1 = a + b;
  let v2 = b + c;
  let v3 = c + d;
  let v4 = d + a;
  let v5 = v1 * v2;
  let v6 = v3 * v4;
  let v7 = v1 + v3;
  let v8 = v2 + v4;
  return (v5 + v6) + (v7 ^ v8) + (v1 + v2 + v3 + v4);
}`,
  },
];
