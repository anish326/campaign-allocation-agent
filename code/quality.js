// Advisory only. The contract ranks by historical rates, not posterior probabilities.
function quality(metric) {
  const { numerator: n, denominator: d, operator, limit } = metric.secondary
  if (n == null || !d || n < 0 || n > d) return { status: 'unavailable' }
  // Jeffreys prior on a binomial event rate. Use unrounded endpoints for the sensitivity flag.
  const p = n / d,
    z = 1.959964,
    k = 1 + (z * z) / d
  const center = (p + (z * z) / (2 * d)) / k
  const half = (z * Math.sqrt((p * (1 - p)) / d + (z * z) / (4 * d * d))) / k
  const adverse = operator === '>=' ? center - half : center + half
  return {
    posterior_mean_pct: (100 * (n + 0.5)) / (d + 1),
    adverse_wilson_pct: 100 * adverse,
    status: (
      operator === '>=' ? adverse * 100 >= limit : adverse * 100 <= limit
    )
      ? 'robust'
      : 'sensitive',
  }
}
module.exports = quality
