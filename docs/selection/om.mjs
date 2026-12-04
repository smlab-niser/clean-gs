/**
 * om's weighted Chebyshev selector: choose a subset from the Pareto front.
 * rows: normalized objective vectors [mask reliability, baseline, dissimilarity, angle].
 * front: nonempty list of indices into rows (preserve its order for ties).
 * weights: four finite nonnegative values, with a positive sum.
 * Return the chosen index INTO rows, not its position in front.
 * Ideal point is [1,1,1,1]; all objectives are maximized.
 *
 * Minimize the largest weighted shortfall from the ideal. Normalize weights.
 * Keep the first front entry when distances tie. Do not mutate the arguments.
 * See PILOT.md and tests/om.test.mjs for hand-computable cases.
 */
export function chooseSubset(rows, front, weights) {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const normalizedWeights = weights.map(weight => weight / weightSum);

  let bestIndex = front[0];
  let bestDistance = Math.max(
    ...rows[bestIndex].map(
      (score, objective) =>
        normalizedWeights[objective] * (1 - score)
    )
  );

  for (let i = 1; i < front.length; i++) {
    const currentIndex = front[i];

    const currentDistance = Math.max(
      ...rows[currentIndex].map(
        (score, objective) =>
          normalizedWeights[objective] * (1 - score)
      )
    );

    // Strict comparison preserves the first entry on a tie.
    if (currentDistance < bestDistance) {
      bestDistance = currentDistance;
      bestIndex = currentIndex;
    }
  }

  return bestIndex;
}
