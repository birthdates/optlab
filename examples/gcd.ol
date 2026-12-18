// Classic Euclidean Greatest Common Divisor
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
}
