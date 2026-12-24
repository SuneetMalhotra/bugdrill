/** Handing drills to a reviewer BugDrill can't call itself: files for any tool, or git branches for a GitHub bot. */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rng, shuffle } from './drill.js';
import { git } from './git.js';
import { normaliseComments, reviewPrompt } from './reviewers.js';
import { baseFiles, extractTree, headFiles, itemDiff, writeFiles } from './workspace.js';

/** Neutral names in shuffled order, so nothing tells the reviewer which pull requests carry a plant. */
export function assignNames(set) {
  const items = shuffle([...set.drills, ...set.controls], rng(set.seed + 1));
  return items.map((item, i) => ({ name: `pr-${String(i + 1).padStart(2, '0')}`, item }));
}

function emptyDir(dir) {
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} is not empty`);
  mkdirSync(dir, { recursive: true });
}

/** One folder per pull request: request.md (the review request) and repo/ (the checkout). */
export function exportFolders(repo, set, dir) {
  emptyDir(dir);
  for (const { name, item } of assignNames(set)) {
    const tree = join(dir, name, 'repo');
    mkdirSync(tree, { recursive: true });
    extractTree(repo, item.sha, tree);
    writeFiles(tree, headFiles(repo, item));
    writeFileSync(join(dir, name, 'request.md'), reviewPrompt(item, itemDiff(repo, item)));
  }
}

/** A new git repository with branches pr-NN-base and pr-NN, ready to push to a private sandbox. */
export function exportBranches(repo, set, dir) {
  emptyDir(dir);
  const g = (...args) => git(dir, ['-c', 'user.name=drill', '-c', 'user.email=drill@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args]);
  g('init', '-q', '-b', 'main');
  g('commit', '-q', '--allow-empty', '-m', 'Start');
  for (const { name, item } of assignNames(set)) {
    g('checkout', '-q', '--orphan', `${name}-base`);
    for (const f of readdirSync(dir)) if (f !== '.git') rmSync(join(dir, f), { recursive: true, force: true });
    extractTree(repo, item.sha, dir);
    const base = baseFiles(repo, item);
    for (const f of item.files) if (!base.some((b) => b.path === f)) rmSync(join(dir, f), { force: true });
    writeFiles(dir, base);
    g('add', '-A', '-f');
    g('commit', '-q', '--allow-empty', '--no-verify', '-m', 'Base');
    g('checkout', '-q', '-b', name);
    writeFiles(dir, headFiles(repo, item));
    g('add', '-A', '-f');
    g('commit', '-q', '--no-verify', '-m', item.title);
  }
  g('checkout', '-q', '-f', 'main');
}

/** Reads <dir>/pr-NN.json files back into a run. A missing or unreadable file is an error for that item, not a clean review. */
export function importReviews(set, dir, reviewer) {
  const items = {};
  for (const { name, item } of assignNames(set)) {
    try {
      items[item.id] = { comments: normaliseComments(JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'))) };
    } catch (e) {
      items[item.id] = { error: e.code === 'ENOENT' ? 'no review file' : e.message };
    }
  }
  return { reviewer, items };
}
