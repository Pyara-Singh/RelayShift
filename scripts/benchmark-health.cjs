// This measures only API health-check requests, not WebRTC media or meeting joins.
const { performance } = require('node:perf_hooks');
const target = process.env.BENCHMARK_URL || 'http://127.0.0.1:3002/health';
const requests = Number(process.env.BENCHMARK_REQUESTS || 200);
const concurrency = Number(process.env.BENCHMARK_CONCURRENCY || 10);
if (!Number.isInteger(requests) || requests < 1 || requests > 10000 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 100) throw new Error('Invalid benchmark settings');
async function main() {
  const times = []; let errors = 0, issued = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: Math.min(concurrency, requests) }, async () => {
    while (issued < requests) {
      issued++; const before = performance.now();
      try { const response = await fetch(target, { signal: AbortSignal.timeout(10000) }); await response.arrayBuffer(); if (!response.ok) errors++; }
      catch { errors++; }
      times.push(performance.now() - before);
    }
  }));
  const elapsed = (performance.now() - start) / 1000;
  times.sort((a, b) => a - b);
  const percentile = p => Number(times[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)].toFixed(2));
  console.log(JSON.stringify({ target, requests, concurrency, errors, durationSeconds: Number(elapsed.toFixed(2)), requestsPerSecond: Number((requests / elapsed).toFixed(2)), latencyMs: { p50: percentile(0.5), p95: percentile(0.95) }, note: 'API health endpoint only; not a media or meeting capacity test.' }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
