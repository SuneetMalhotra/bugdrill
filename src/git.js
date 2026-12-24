import { execFileSync } from 'node:child_process';

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export function git(repo, args, opts = {}) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

/** Non-merge commits, newest first, without reverts, reverted commits or hotfixes. */
export function candidateCommits(repo, { head = 'HEAD', limit = 400 } = {}) {
  const raw = git(repo, ['log', '--no-merges', `-n${limit}`, '--format=%H%x1f%P%x1f%s%x1f%b%x1e', head]);
  const commits = raw.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [sha, parent, subject, body = ''] = r.split('\x1f');
    return { sha, parent: parent || EMPTY_TREE, subject, body };
  });
  const reverted = new Set(commits.flatMap((c) => [...c.body.matchAll(/reverts commit ([0-9a-f]{7,40})/gi)].map((m) => m[1])));
  const wasReverted = (sha) => [...reverted].some((r) => sha.startsWith(r));
  return commits.filter((c) => !/\b(revert|hotfix|wip)\b/i.test(c.subject) && !wasReverted(c.sha));
}

/** Regular files a commit added or modified, with the size of each file's diff. */
export function changedFiles(repo, { sha, parent }) {
  const raw = git(repo, ['diff', '--raw', '--no-renames', '--numstat', '-z', parent, sha]);
  const parts = raw.split('\0').filter(Boolean);
  const status = new Map();
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const meta = /^:\d+ (\d+) \w+ \w+ ([A-Z])/.exec(parts[i]);
    if (meta) { status.set(parts[++i], { mode: meta[1], kind: meta[2] }); continue; }
    const [added, removed, path] = parts[i].split('\t');
    const s = status.get(path);
    if (added === '-' || !s || s.kind === 'D' || !s.mode.startsWith('100')) continue;
    files.push({ path, isNew: s.kind === 'A', size: Number(added) + Number(removed) });
  }
  return files;
}

export function fileAt(repo, rev, path) {
  return git(repo, ['show', `${rev}:${path}`]);
}

/** New-file line numbers a commit added in one file. */
export function addedLines(repo, { sha, parent }, path) {
  const diff = git(repo, ['diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', parent, sha, '--', path]);
  const added = new Set();
  for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const count = m[2] === undefined ? 1 : Number(m[2]);
    for (let i = 0; i < count; i++) added.add(Number(m[1]) + i);
  }
  return added;
}
