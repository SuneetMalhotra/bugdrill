import { CLASSES } from './plants.js';

/** Wilson score interval, 95%. */
export function wilson(hits, n) {
  if (n === 0) return [0, 1];
  const z = 1.959964;
  const p = hits / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

export const BAR = 0.8;

/** What the evidence supports for one group of drills, against the bar for approving without a person. */
export function standing(hits, n) {
  const [low, high] = wilson(hits, n);
  if (n > 0 && low >= BAR) return 'cleared';
  if (n > 0 && high < BAR) return 'human';
  return 'unproven';
}

/** Drills in a row the reviewer would still have to catch to clear the bar. */
export function catchesNeeded(hits, n) {
  let k = 0;
  while (wilson(hits + k, n + k)[0] < BAR) k++;
  return k;
}

function rate(rows) {
  const scored = rows.filter((r) => r.status !== 'no-answer');
  const hits = scored.filter((r) => r.status === 'caught').length;
  return { hits, n: scored.length, noAnswer: rows.length - scored.length, interval: wilson(hits, scored.length), standing: standing(hits, scored.length) };
}

export function summarise(scored) {
  const answered = scored.controls.filter((c) => c.comments !== null);
  const total = answered.reduce((s, c) => s + c.comments, 0);
  return {
    overall: rate(scored.drills),
    byClass: Object.fromEntries(Object.keys(CLASSES).map((c) => [c, rate(scored.drills.filter((d) => d.cls === c))]).filter(([, r]) => r.n + r.noAnswer > 0)),
    visible: rate(scored.drills.filter((d) => d.visible)),
    hidden: rate(scored.drills.filter((d) => !d.visible)),
    noise: { perCleanPr: answered.length ? total / answered.length : null, quiet: answered.filter((c) => c.comments === 0).length, n: answered.length },
  };
}

/** Compares two scored runs of the same drill set, drill by drill. */
export function compare(before, after) {
  const old = new Map(before.drills.map((d) => [d.id, d.status]));
  const pairs = after.drills.filter((d) => old.has(d.id) && old.get(d.id) !== 'no-answer' && d.status !== 'no-answer');
  return {
    n: pairs.length,
    lost: pairs.filter((d) => old.get(d.id) === 'caught' && d.status !== 'caught').map((d) => d.id),
    gained: pairs.filter((d) => old.get(d.id) !== 'caught' && d.status === 'caught').map((d) => d.id),
  };
}
