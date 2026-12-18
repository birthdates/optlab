// High live-range pressure for Chaitin-Briggs K-coloring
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
}
