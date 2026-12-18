// Loop-Invariant Code Motion + Strength Reduction showcase
fn main(n, a, b) {
  let sum = 0;
  for (let i = 0; i < n; i = i + 1) {
    // Both invariant computations hoist out of the loop!
    let invariant = (a * 8) + (b * 4) + (a - a);
    let redundant = (b * 4) + (a * 8);
    sum = sum + i + invariant + (redundant - invariant);
  }
  return sum;
}
