import { spawn } from 'node:child_process';
import { itemDiff, withCheckout } from './workspace.js';

export function reviewPrompt(item, diff) {
  return `Review this pull request. The working directory holds the repository with the change applied.

Title: ${item.title}

Report only problems you would want fixed before this is merged. Skip style and naming.
Reply with a JSON array and nothing else. Each entry is
{"file": "path/in/repo", "line": <line number in the new version of the file>, "comment": "what is wrong and why it matters"}
For removed code, give the line where it used to be. If nothing needs fixing, reply [].

Diff:

${diff}`;
}

/** Turns "claude", "claude:sonnet" or "cmd:<shell command>" into something to run. */
export function parseReviewer(spec) {
  if (spec.startsWith('cmd:')) return { file: 'sh', args: ['-c', spec.slice(4)] };
  const m = /^claude(?::([\w.[\]-]+))?$/.exec(spec);
  if (m) return { file: 'claude', args: ['-p', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--no-session-persistence', ...(m[1] ? ['--model', m[1]] : [])] };
  throw new Error(`Unknown reviewer "${spec}". Use claude, claude:<model> or cmd:<shell command>.`);
}

const running = new Set();

/** Stops a command and everything it started: killing only the shell would leave the reviewer working, and billing. */
function stop(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
}

/** Commands run in their own process groups, so Ctrl-C doesn't reach them by itself. */
export const stopAll = () => running.forEach(stop);

export function runCommand({ file, args }, { input, cwd, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    running.add(child);
    let out = ''; let err = '';
    const timer = setTimeout(() => { stop(child); reject(new Error(`no answer after ${timeoutMs / 1000}s`)); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.on('error', () => {}); // a command that ignores its input closes the pipe early
    child.on('error', (e) => { running.delete(child); clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      running.delete(child);
      clearTimeout(timer);
      if (code === 0) resolve(out); else reject(new Error(`exit ${code}: ${(err || out).trim().slice(-300)}`));
    });
    child.stdin.end(input);
  });
}

/** Where the JSON value that starts at `start` ends, or -1. Valid JSON can only end at its own closing bracket. */
function valueEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++; } else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) return i;
  }
  return -1;
}

/**
 * Finds the answer in a model's reply: the longest span that parses as a list of objects ('[')
 * or as an object ('{'). The longest one, so that "items[]" in a sentence isn't read as "no comments".
 */
export function extractJson(text, open) {
  const fits = (v) => open === '{' || v.every((x) => x !== null && typeof x === 'object');
  let best = null;
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, start + 1)) {
    const end = valueEnd(text, start);
    if (end - start <= (best?.length ?? 0)) continue;
    try {
      const value = JSON.parse(text.slice(start, end + 1));
      if (fits(value)) best = { value, length: end - start };
    } catch { /* not JSON */ }
  }
  if (!best) throw new Error('the reply had no readable JSON');
  return best.value;
}

/**
 * Reads review comments in BugDrill's own format or as GitHub's
 * "list review comments on a pull request" API returns them.
 */
export function normaliseComments(list) {
  if (!Array.isArray(list)) throw new Error('expected a list of comments');
  return list.map((c) => {
    const file = c.file ?? c.path;
    const comment = c.comment ?? c.body;
    if (typeof file !== 'string' || typeof comment !== 'string') throw new Error('a comment has no file or no text');
    const line = Number(c.line ?? c.original_line);
    return { file: file.replace(/^(\.\/|b\/)/, ''), line: Number.isInteger(line) && line > 0 ? line : null, comment };
  });
}

export async function reviewItem(repo, item, reviewer, { timeoutMs = 600_000 } = {}) {
  const input = reviewPrompt(item, itemDiff(repo, item));
  const started = Date.now();
  const reply = await withCheckout(repo, item, (cwd) => runCommand(reviewer, { input, cwd, timeoutMs }));
  return { comments: normaliseComments(extractJson(reply, '[')), seconds: Math.round((Date.now() - started) / 1000) };
}

/** Runs fn over items, a few at a time. */
export async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}
