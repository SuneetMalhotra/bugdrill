import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EMPTY_TREE, changedFiles, fileAt, git } from './git.js';
import { applyPlant } from './plants.js';

/** Head contents of the files in a drill or control, with the plant applied when it has one. */
export function headFiles(repo, item) {
  return item.files.map((path) => {
    const source = fileAt(repo, item.sha, path);
    return { path, text: item.plant?.file === path ? applyPlant(source, item.plant) : source };
  });
}

export function baseFiles(repo, item) {
  const isNew = new Map(changedFiles(repo, item).map((f) => [f.path, f.isNew]));
  return item.files.filter((p) => !isNew.get(p)).map((path) => ({ path, text: fileAt(repo, item.parent, path) }));
}

export function writeFiles(dir, files) {
  for (const f of files) {
    const to = join(dir, f.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, f.text);
  }
}

/** The pull request's diff, as a reviewer would see it. */
export function itemDiff(repo, item) {
  const dir = mkdtempSync(join(tmpdir(), 'review-'));
  try {
    mkdirSync(join(dir, 'a')); mkdirSync(join(dir, 'b'));
    writeFiles(join(dir, 'a'), baseFiles(repo, item));
    writeFiles(join(dir, 'b'), headFiles(repo, item));
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-renames', '--no-prefix', '-U5', 'a', 'b'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0 && r.status !== 1) throw new Error(`git diff failed: ${r.stderr}`);
    return r.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function extractTree(repo, rev, dir) {
  if (rev === EMPTY_TREE) return;
  const tar = git(repo, ['archive', '--format=tar', rev], { encoding: 'buffer' });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
}

/**
 * Checks the head of a pull request out into a temporary folder and calls fn with it.
 * The folder has no git history and nothing in its name or contents says a bug was planted.
 */
export async function withCheckout(repo, item, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'review-'));
  try {
    extractTree(repo, item.sha, dir);
    writeFiles(dir, headFiles(repo, item));
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
