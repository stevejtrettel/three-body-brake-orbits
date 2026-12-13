// Runge–Kutta order conditions via rooted trees (Butcher).
//
// A method with coupling matrix A and weights w has order p iff
//     Σ_i w_i Φ_i(t) = 1/γ(t)        for every rooted tree t with |t| ≤ p,
// where the stage vector is Φ(t) = Π_{children s} (A Φ(s)) (componentwise; a
// leaf gives the all-ones vector) and γ(t) = |t| · Π_{children s} γ(s).
// For continuous (dense) output with weights w(θ) the right side is θ^|t|/γ(t).
//
// Used to check every coefficient table in the repo.

export interface RootedTree {
  readonly order: number;
  readonly gamma: number;
  readonly children: readonly number[]; // indices into the tree list
}

/** All rooted trees with at most `maxOrder` nodes, ordered by number of nodes. */
export function rootedTrees(maxOrder: number): RootedTree[] {
  const list: RootedTree[] = [{ order: 1, gamma: 1, children: [] }];
  for (let n = 2; n <= maxOrder; n++) {
    const smaller = list.length; // trees with < n nodes are list[0..smaller)
    // Multisets of smaller trees with n − 1 nodes in total, chosen with
    // non-decreasing index so each multiset appears once.
    const extend = (remaining: number, lo: number, chosen: number[]): void => {
      if (remaining === 0) {
        let gamma = n;
        for (const k of chosen) gamma *= list[k]!.gamma;
        list.push({ order: n, gamma, children: [...chosen] });
        return;
      }
      for (let k = lo; k < smaller; k++) {
        const size = list[k]!.order;
        if (size > remaining) continue;
        chosen.push(k);
        extend(remaining - size, k, chosen);
        chosen.pop();
      }
    };
    extend(n - 1, 0, []);
  }
  return list;
}

/** Stage vectors Φ(t) for every tree, for an s-stage coupling matrix `a`. */
export function stageVectors(a: readonly (readonly number[])[], trees: readonly RootedTree[]): Float64Array[] {
  const s = a.length;
  const phi: Float64Array[] = [];
  for (const t of trees) {
    const v = new Float64Array(s).fill(1);
    for (const k of t.children) {
      const child = phi[k]!;
      for (let i = 0; i < s; i++) {
        let sum = 0;
        for (let j = 0; j < s; j++) sum += a[i]![j]! * child[j]!;
        v[i]! *= sum;
      }
    }
    phi.push(v);
  }
  return phi;
}

/**
 * Worst residual |Σ w_i Φ_i(t) − θ^|t|/γ(t)| over trees of each order.
 * Entry p of the result is for order p (entry 0 unused). `weights` may be
 * shorter than the number of stages; missing entries are zero.
 */
export function orderResiduals(
  a: readonly (readonly number[])[],
  weights: readonly number[],
  maxOrder: number,
  theta = 1,
): number[] {
  const trees = rootedTrees(maxOrder);
  const phi = stageVectors(a, trees);
  const worst = new Array<number>(maxOrder + 1).fill(0);
  trees.forEach((t, k) => {
    let lhs = 0;
    for (let i = 0; i < weights.length; i++) lhs += weights[i]! * phi[k]![i]!;
    const r = Math.abs(lhs - theta ** t.order / t.gamma);
    worst[t.order] = Math.max(worst[t.order]!, r);
  });
  return worst;
}
