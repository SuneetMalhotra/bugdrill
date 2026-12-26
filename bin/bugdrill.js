#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildDrills, rng, shuffle } from '../src/drill.js';
import { exportBranches, exportFolders, importReviews } from '../src/exchange.js';
import { CLASSES } from '../src/plants.js';
import { reportHtml } from '../src/report.js';
import { parseReviewer, pool, reviewItem, stopAll } from '../src/reviewers.js';
import { commandJudge, folderJudge, scoreRun } from '../src/score.js';
import { compare, summarise } from '../src/stats.js';

const HELP = `bugdrill: fire drills for AI code reviewers

  bugdrill plant  --repo DIR [--count 24] [--seed 1] [--include REGEX]   build drills from past commits
  bugdrill run    --repo DIR --reviewer claude[:model]|cmd:COMMAND       review every drill and its clean copy
  bugdrill export --repo DIR --to DIR [--branches]                       hand the drills to another tool or a GitHub bot
  bugdrill import --from DIR --name NAME                                 read that tool's comments (pr-NN.json)
  bugdrill score  --name NAME [--judge claude[:model]|cmd:COMMAND|DIR]   decide what was caught
  bugdrill report --name NAME [--name NAME ...]                          write report.html
  bugdrill gate   --baseline FILE --name NAME [--max-lost 0]             exit 1 if catches were lost

Files are kept in .bugdrill/ (change with --dir). drills.json is the answer key: keep it away from the reviewer.`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    repo: { type: 'string', default: '.' }, dir: { type: 'string', default: '.bugdrill' },
    count: { type: 'string', default: '24' }, seed: { type: 'string', default: '1' }, include: { type: 'string' },
    'per-commit': { type: 'string', default: '2' }, commits: { type: 'string', default: '400' }, 'max-lines': { type: 'string', default: '400' },
    reviewer: { type: 'string' }, judge: { type: 'string' }, name: { type: 'string', multiple: true }, jobs: { type: 'string', default: '3' },
    to: { type: 'string' }, from: { type: 'string' }, branches: { type: 'boolean', default: false },
    baseline: { type: 'string' }, 'max-lost': { type: 'string', default: '0' }, help: { type: 'boolean', short: 'h' },
  },
});

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const save = (f, data) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(data, null, 1) + '\n'); };
const need = (name) => { if (!o[name]?.length) throw new Error(`--${name} is needed`); return o[name]; };
const number = (name) => { const n = Number(o[name]); if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a whole number`); return n; };
const slug = (s) => s.replace(/[^\w.-]+/g, '-').slice(0, 60);
const key = join(o.dir, 'drills.json');
const runFile = (name) => join(o.dir, `${slug(name)}.run.json`);
const scoreFile = (name) => join(o.dir, `${slug(name)}.score.json`);
const pct = (r) => (r.n ? `${r.hits}/${r.n} (95% interval ${Math.round(r.interval[0] * 100)}-${Math.round(r.interval[1] * 100)}%)` : 'no answers');

const commands = {
  plant() {
    const set = buildDrills(resolve(o.repo), {
      count: number('count'), seed: number('seed'), perCommit: number('per-commit'), commits: number('commits'), maxLines: number('max-lines'),
      include: o.include ? new RegExp(o.include) : null,
    });
    if (!set.drills.length) throw new Error('No place to plant a bug was found. Try more --commits or a wider --include.');
    save(key, set);
    console.log(`${set.drills.length} drills and ${set.controls.length} clean copies written to ${key}`);
    for (const cls of Object.keys(CLASSES)) console.log(`  ${String(set.drills.filter((d) => d.plant.cls === cls).length).padStart(3)}  ${cls}`);
  },

  async run() {
    const spec = need('reviewer');
    const reviewer = parseReviewer(spec);
    const name = o.name?.[0] ?? spec;
    const set = read(key);
    const file = runFile(name);
    const run = existsSync(file) ? read(file) : { reviewer: name, items: {} };
    const todo = shuffle([...set.drills, ...set.controls], rng(set.seed + 2)).filter((i) => !run.items[i.id]?.comments);
    await pool(todo, Math.max(1, number('jobs')), async (item) => {
      try { run.items[item.id] = await reviewItem(resolve(o.repo), item, reviewer); } catch (e) { run.items[item.id] = { error: e.message }; }
      save(file, run);
      const r = run.items[item.id];
      console.log(`${item.id}  ${r.error ? `no answer: ${r.error}` : `${r.comments.length} comments, ${r.seconds}s`}`);
    });
    if (Object.values(run.items).some((i) => i.error)) { console.error('Some reviews gave no answer. Run the same command again to retry only those.'); process.exitCode = 2; }
  },

  export() {
    (o.branches ? exportBranches : exportFolders)(resolve(o.repo), read(key), resolve(need('to')));
    console.log(`Written to ${o.to}`);
  },

  import() {
    const [name] = need('name');
    const run = importReviews(read(key), need('from'), name);
    save(runFile(name), run);
    const failed = Object.values(run.items).filter((i) => i.error).length;
    console.log(`${Object.keys(run.items).length - failed} reviews read, ${failed} missing or unreadable`);
    if (failed) process.exitCode = 2;
  },

  async score() {
    const [name] = need('name');
    const folder = o.judge && !/^(claude(:|$)|cmd:)/.test(o.judge) ? folderJudge(o.judge) : null;
    const judge = folder?.judge ?? (o.judge ? commandJudge(o.judge) : undefined);
    const label = folder ? 'answered questions' : o.judge ?? 'place and keywords';
    const scored = await scoreRun(read(key), { ...read(runFile(name)), judge: label }, judge);
    if (folder?.waiting.size) throw new Error(`${folder.waiting.size} questions are waiting in ${o.judge}. Answer each ID.md in ID.json, then run this again.`);
    save(scoreFile(name), scored);
    const s = summarise(scored);
    console.log(`${name}: caught ${pct(s.overall)}`);
    for (const [cls, r] of Object.entries(s.byClass)) console.log(`  ${cls.padEnd(18)} ${pct(r)}  ${r.standing}`);
    if (s.noise.n) console.log(`  ${s.noise.perCleanPr.toFixed(1)} comments per clean pull request`);
    if (s.overall.noAnswer) console.log(`  ${s.overall.noAnswer} drills had no answer and are not counted`);
  },

  report() {
    const file = join(o.dir, 'report.html');
    writeFileSync(file, reportHtml(read(key), need('name').map((n) => ({ scored: read(scoreFile(n)), run: read(runFile(n)) }))));
    console.log(`Written to ${file}`);
  },

  gate() {
    const c = compare(read(need('baseline')), read(scoreFile(need('name')[0])));
    if (!c.n) throw new Error('The two runs share no answered drills, so nothing was compared.');
    console.log(`${c.n} drills compared. Lost: ${c.lost.join(', ') || 'none'}. Gained: ${c.gained.join(', ') || 'none'}.`);
    if (c.lost.length > number('max-lost')) process.exitCode = 1;
  },
};

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(signal, () => { stopAll(); process.exit(code); });

try {
  if (o.help || !positionals.length) console.log(HELP);
  else if (!Object.hasOwn(commands, positionals[0])) throw new Error(`Unknown command "${positionals[0]}".\n\n${HELP}`);
  else await commands[positionals[0]]();
} catch (e) {
  console.error(`bugdrill: ${e.message}`);
  process.exitCode = 2;
}
