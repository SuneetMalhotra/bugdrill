import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedLines, candidateCommits, changedFiles, fileAt, git } from './git.js';
import { CLASSES, applyPlant, findPlants, langOf } from './plants.js';

/** Small seeded generator (mulberry32), so a drill set can be rebuilt exactly. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 'ok', 'broken' or 'unchecked' (TypeScript, JSX, or no Python installed). */
export function syntax(source, path) {
  if (langOf(path) === 'py') {
    const r = spawnSync('python3', ['-I', '-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: source, encoding: 'utf8' });
    if (r.error) return 'unchecked';
    return r.status === 0 ? 'ok' : 'broken';
  }
  if (!/\.[cm]?js$/.test(path)) return 'unchecked';
  const dir = mkdtempSync(join(tmpdir(), 'review-'));
  try {
    const check = (ext) => { const f = join(dir, `f.${ext}`); writeFileSync(f, source); return spawnSync(process.execPath, ['--check', f]).status === 0; };
    return check('mjs') || check('cjs') ? 'ok' : 'broken';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The planted file plus as many of the commit's other files as fit, so a huge commit becomes a reviewable one. */
function slice(files, main, maxLines) {
  const picked = [main];
  let total = main.size;
  for (const f of files) {
    if (f !== main && total + f.size <= maxLines) { picked.push(f); total += f.size; }
  }
  return picked.map((f) => f.path).sort();
}

/** How far from the pull request's own changes an existing line may be planted. */
const REACH = 25;

export function buildDrills(repo, { head = 'HEAD', count = 24, seed = 1, maxLines = 400, perCommit = 2, commits = 400, include = null } = {}) {
  const random = rng(seed);
  const sites = [];
  // Newest first; stop once every class has plenty of commits to choose from.
  const enough = Math.ceil(count / Object.keys(CLASSES).length) * 4;
  const seen = new Set();
  const plenty = () => Object.keys(CLASSES)
    .filter((cls) => cls !== 'await-missing' || seen.has('js')) // Python code has no such plants to wait for
    .every((cls) => new Set(sites.filter((s) => s.plant.cls === cls).map((s) => s.commit.sha)).size >= enough);
  for (const commit of candidateCommits(repo, { head, limit: commits })) {
    if (plenty()) break;
    const files = changedFiles(repo, commit).filter((f) => !include || include.test(f.path));
    for (const f of files) {
      if (!langOf(f.path) || f.size > maxLines || f.size === 0) continue;
      seen.add(langOf(f.path));
      const source = fileAt(repo, commit.sha, f.path);
      const plants = findPlants(source, f.path);
      if (!plants.length) continue;
      const added = addedLines(repo, commit, f.path);
      for (const p of plants) {
        const span = Array.from({ length: p.end - p.start + 1 }, (_, i) => p.start + i);
        const isNew = span.every((l) => added.has(l));
        const isOld = !f.isNew && span.every((l) => !added.has(l)) && [...added].some((l) => Math.abs(l - p.start) <= REACH);
        if (!isNew && !isOld) continue;
        // A weak assertion in a brand-new test has no stronger version to compare with, so it isn't a fair drill.
        if (p.cls === 'test-weakened' && !isOld) continue;
        sites.push({ commit, files, file: f, source, plant: { ...p, visible: isOld } });
      }
    }
  }

  // Alternate between changes the diff shows and mistakes hidden in new code, so a set has both.
  const queues = Object.keys(CLASSES).map((cls) => {
    const mine = shuffle(sites.filter((s) => s.plant.cls === cls), random);
    const shown = mine.filter((s) => s.plant.visible);
    const hidden = mine.filter((s) => !s.plant.visible);
    return Array.from({ length: Math.max(shown.length, hidden.length) }, (_, i) => [hidden[i], shown[i]]).flat().filter(Boolean);
  });
  const perSha = new Map();
  const usedText = new Set();
  const chosen = [];
  while (chosen.length < count && queues.some((q) => q.length)) {
    for (const q of queues) {
      while (q.length && chosen.length < count) {
        const s = q.shift();
        const before = s.source.split('\n').slice(s.plant.start - 1, s.plant.end);
        const key = `${s.file.path}:${before.join('\n')}`;
        if ((perSha.get(s.commit.sha) ?? 0) >= perCommit || usedText.has(key)) continue;
        const state = syntax(applyPlant(s.source, s.plant), s.file.path);
        if (state === 'broken') continue;
        perSha.set(s.commit.sha, (perSha.get(s.commit.sha) ?? 0) + 1);
        usedText.add(key);
        chosen.push({ ...s, before, state });
        break;
      }
    }
  }

  const controls = [];
  const drills = chosen.map((s, i) => {
    const files = slice(s.files, s.file, maxLines);
    const { sha, parent, subject: title } = s.commit;
    let control = controls.find((c) => c.sha === sha && c.files.join('\0') === files.join('\0'));
    if (!control) {
      control = { id: `C${String(controls.length + 1).padStart(2, '0')}`, sha, parent, title, files };
      controls.push(control);
    }
    const { cls, start, end, after, why, visible } = s.plant;
    return {
      id: `D${String(i + 1).padStart(2, '0')}`, control: control.id, sha, parent, title, files,
      plant: { cls, file: s.file.path, start, end, before: s.before, after, why, visible, syntax: s.state },
    };
  });
  return { version: 1, head: git(repo, ['rev-parse', head]).trim(), seed, drills, controls };
}
