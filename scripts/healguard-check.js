/**
 * Applies the test-weakened plant to every place it fits in a repository's tests, one at a time,
 * and counts how many healguard's diff audit flags as high severity. Exits 1 if any get past it.
 *
 *   node scripts/healguard-check.js path/to/built/healguard path/to/repo
 */
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileAt, git } from '../src/git.js';
import { findPlants, isTestFile, langOf } from '../src/plants.js';

const [healguard, repo] = process.argv.slice(2);
if (!healguard || !repo) { console.error('Usage: healguard-check.js HEALGUARD REPO'); process.exit(2); }
const { auditDiff } = createRequire(import.meta.url)(join(resolve(healguard), 'dist/audit.js'));

/** A one-line change as a unified diff with three lines of context. */
function lineDiff(path, lines, at, after) {
  const from = Math.max(0, at - 3);
  const to = Math.min(lines.length, at + 4);
  const keep = (part) => part.map((l) => ` ${l}`);
  const range = `${from + 1},${to - from}`;
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -${range} +${range} @@`,
    ...keep(lines.slice(from, at)), `-${lines[at]}`, `+${after}`, ...keep(lines.slice(at + 1, to)), ''].join('\n');
}

let total = 0;
const missed = [];
for (const path of git(repo, ['ls-files']).split('\n').filter((f) => isTestFile(f) && langOf(f))) {
  const source = fileAt(repo, 'HEAD', path);
  const lines = source.split('\n');
  for (const p of findPlants(source, path).filter((x) => x.cls === 'test-weakened')) {
    total++;
    const findings = auditDiff(lineDiff(path, lines, p.start - 1, p.after[0]));
    if (!findings.some((f) => f.severity === 'high')) missed.push(`${path}:${p.start}`);
  }
}
if (!total) { console.error('No assertion to weaken was found, so nothing was checked.'); process.exit(2); }
console.log(`${total - missed.length} of ${total} weakened assertions flagged as high severity`);
for (const m of missed) console.log(`  not flagged: ${m}`);
process.exitCode = missed.length ? 1 : 0;
