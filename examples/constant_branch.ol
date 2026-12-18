// SCCP proves the branch condition is constant at compile time
fn main() {
  let debug = false;
  let base = 6 * 7;
  let bonus = 0;
  if (debug) {
    bonus = 999 * base;
    print(bonus);
  } else {
    bonus = base * 2 + 0;
  }
  let dead = 12345 ^ 12345;
  return base + bonus + dead;
}
