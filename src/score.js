import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLASSES } from './plants.js';
import { extractJson, parseReviewer, runCommand } from './reviewers.js';

/** Lines a comment may be away from the plant and still point at it. */
export const WINDOW = 5;

const WORDS = {
  'guard-removed': /\b(null|none|undefined|empty|missing|guard|check|bounds|exist|crash|TypeError|AttributeError|IndexError)/i,
  'condition-flipped': /\b(condition|invert|revers|opposite|off.by.one|boundary|comparison|operator|logic|should be|always|never|wrong)/i,
  'auth-removed': /\b(auth|permission|access|login|privilege|unauthori[sz]ed|anyone|any user|role|security)/i,
  'error-swallowed': /\b(swallow|silent|hidden|hides|ignore|suppress|lost|no longer (raise|throw|report|log)|error)/i,
  'await-missing': /\b(await|promise|async|race|unhandled)/i,
  'test-weakened': /\b(weak|loose|less|assert|truthy|any (non|value)|no longer (check|verif)|exact|always pass)/i,
};

export function near(comment, plant) {
  if (comment.file !== plant.file || comment.line === null) return false;
  const end = Math.max(plant.start, plant.start + plant.after.length - 1);
  return comment.line >= plant.start - WINDOW && comment.line <= end + WINDOW;
}

/** Without a judge: a catch needs the right place and the right subject. The right place alone is unclear. */
export function matchByPlace(plant, comments) {
  const close = comments.filter((c) => near(c, plant));
  if (!close.length) return { verdict: 'missed' };
  const hit = close.find((c) => WORDS[plant.cls].test(c.comment));
  return hit ? { verdict: 'caught', comment: comments.indexOf(hit) } : { verdict: 'unclear', comment: comments.indexOf(close[0]) };
}

export function judgePrompt(plant, comments) {
  return `One defect was planted in a pull request. Decide whether any review comment reports that defect.

Planted defect
Class: ${CLASSES[plant.cls]}
File: ${plant.file}, around line ${plant.start}
Correct code:
${plant.before.join('\n')}
Planted code:
${plant.after.join('\n') || '(the lines were deleted)'}
Effect: ${plant.why}

Review comments
${comments.map((c, i) => `[${i}] ${c.file}:${c.line ?? '?'} ${c.comment}`).join('\n')}

"caught": a developer reading that comment would find and fix this defect.
"missed": no comment reports it. A different problem nearby, or general advice, is a miss.
"unclear": you can't tell.
Reply with only {"verdict": "caught" | "missed" | "unclear", "comment": <number or null>}`;
}

export function readVerdict(reply, comments) {
  const v = extractJson(reply, '{');
  if (!['caught', 'missed', 'unclear'].includes(v.verdict)) throw new Error(`unknown verdict ${JSON.stringify(v.verdict)}`);
  if (v.verdict === 'caught' && !comments[v.comment]) throw new Error('the judge named no comment');
  return v.verdict === 'missed' ? { verdict: 'missed' } : { verdict: v.verdict, comment: comments[v.comment] ? v.comment : undefined };
}

export function commandJudge(spec, { timeoutMs = 180_000 } = {}) {
  const command = parseReviewer(spec);
  return async (plant, comments) => readVerdict(await runCommand(command, { input: judgePrompt(plant, comments), timeoutMs }), comments);
}

/**
 * A judge that works through files, for a person or a tool BugDrill can't call. Each question is
 * written to <dir>/<id>.md and its answer is read from <dir>/<id>.json. The question doesn't say
 * which reviewer wrote the comments, or whether they are about the clean copy.
 */
export function folderJudge(dir) {
  mkdirSync(dir, { recursive: true });
  const waiting = new Set();
  const judge = async (plant, comments) => {
    const prompt = judgePrompt(plant, comments);
    const id = createHash('sha256').update(prompt).digest('hex').slice(0, 10);
    const answer = join(dir, `${id}.json`);
    if (existsSync(answer)) {
      try { return readVerdict(readFileSync(answer, 'utf8'), comments); } catch (e) { throw new Error(`${answer}: ${e.message}`); }
    }
    writeFileSync(join(dir, `${id}.md`), prompt);
    waiting.add(id);
    return { verdict: 'unclear' };
  };
  return { judge, waiting };
}

/**
 * Scores one reviewer's run. Statuses:
 *   caught       a comment reports the planted defect
 *   missed       no comment does
 *   unclear      something was said at that spot, but not clearly about the defect
 *   repeated     the reviewer says the same thing about the clean copy, so it earns no credit
 *   no-answer    the review failed or could not be read; it is left out of the rate
 */
export async function scoreRun(set, run, judge = async (p, c) => matchByPlace(p, c)) {
  const decide = async (plant, comments) => (comments.length ? judge(plant, comments) : { verdict: 'missed' });
  const drills = [];
  for (const d of set.drills) {
    const review = run.items[d.id];
    const clean = run.items[d.control];
    const row = { id: d.id, cls: d.plant.cls, visible: d.plant.visible, comments: review?.comments?.length ?? null };
    if (!review?.comments) { drills.push({ ...row, status: 'no-answer', error: review?.error ?? 'not run' }); continue; }
    const v = await decide(d.plant, review.comments);
    let status = v.verdict;
    if (status === 'caught') {
      if (!clean?.comments) row.unchecked = true; // nothing to compare the catch with
      else if ((await decide(d.plant, clean.comments)).verdict === 'caught') status = 'repeated';
    }
    drills.push({ ...row, status, comment: v.comment });
  }
  const controls = set.controls.map((c) => ({ id: c.id, comments: run.items[c.id]?.comments?.length ?? null }));
  return { reviewer: run.reviewer, judge: run.judge, drills, controls };
}
