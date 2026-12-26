import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { buildDrills } from '../src/drill.js';
import { assignNames, exportBranches, exportFolders, importReviews } from '../src/exchange.js';
import { applyPlant, findPlants, mask } from '../src/plants.js';
import { extractJson, normaliseComments, parseReviewer, reviewItem, runCommand } from '../src/reviewers.js';
import { folderJudge, matchByPlace, readVerdict, scoreRun } from '../src/score.js';
import { catchesNeeded, compare, standing, summarise, wilson } from '../src/stats.js';
import { itemDiff, withCheckout } from '../src/workspace.js';

const BIN = new URL('../bin/bugdrill.js', import.meta.url).pathname;
const APP_V1 = `export async function total(cart) {
  if (!cart) throw new Error('no cart');
  let sum = 0;
  for (let i = 0; i < cart.items.length; i++) sum += cart.items[i].price;
  return sum;
}
`;
const APP_V2 = APP_V1 + `
export async function remove(user, cart, id) {
  if (!user.isAdmin) {
    throw new Error('forbidden');
  }
  try {
    await cart.remove(id);
  } catch (e) {
    throw new Error('remove failed', { cause: e });
  }
  const left = await total(cart);
  return left;
}
`;
const TEST_V1 = `import assert from 'node:assert';
test('total', async () => {
  const t = await total(cart);
  assert.equal(t, 42);
});
`;

let repo;
before(() => {
  repo = mkdtempSync(join(tmpdir(), 'bd-repo-'));
  const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { stdio: 'pipe' });
  g('init', '-q');
  mkdirSync(join(repo, 'test'));
  writeFileSync(join(repo, 'cart.js'), APP_V1);
  writeFileSync(join(repo, 'test/cart.test.js'), TEST_V1);
  g('add', '-A'); g('commit', '-qm', 'Add cart');
  writeFileSync(join(repo, 'cart.js'), APP_V2);
  writeFileSync(join(repo, 'test/cart.test.js'), TEST_V1 + "test('remove', () => {});\n");
  g('add', '-A'); g('commit', '-qm', 'Remove items from the cart');
});

const plantsOf = (src, path) => findPlants(src, path).map((p) => [p.cls, p.start]);

test('finds each JavaScript defect class', () => {
  const found = plantsOf(APP_V2, 'cart.js');
  for (const want of [['guard-removed', 2], ['condition-flipped', 4], ['auth-removed', 9], ['error-swallowed', 15], ['await-missing', 13], ['await-missing', 17]]) {
    assert.ok(found.some((f) => f[0] === want[0] && f[1] === want[1]), `${want} in ${JSON.stringify(found)}`);
  }
  assert.deepEqual(plantsOf(TEST_V1, 'test/cart.test.js'), [['test-weakened', 4]]);
});

test('finds each Python defect class', () => {
  const src = ['@login_required', 'def view(request, x):', '    if x is None:', '        return None', '    try:', '        go(x)', '    except ValueError as e:', '        raise Http404(e)', '    if x.a and x.b:', '        go(x)', '    return x', ''].join('\n');
  assert.deepEqual(plantsOf(src, 'views.py'), [['auth-removed', 1], ['guard-removed', 3], ['error-swallowed', 8], ['condition-flipped', 9]]);
});

test('a check that lets someone in is not an access check to remove', () => {
  assert.deepEqual(plantsOf('def ok(u):\n    if u.is_superuser:\n        return True\n    return u.owns\n', 'a.py'), []);
  assert.deepEqual(plantsOf('def ok(u):\n    if not u.is_superuser:\n        return False\n    return u.owns\n', 'a.py'), [['auth-removed', 2]]);
});

test('leaves strings, comments, docstrings and else branches alone', () => {
  assert.equal(mask(`if (a === 'x < y') // b < c`, 'js').includes('<'), false);
  assert.deepEqual(plantsOf('"""\nif x is None:\n    return\nmore\n"""\n', 'a.py'), []);
  assert.deepEqual(plantsOf('def f(x):\n    if not x:\n        return 1\n    else:\n        go()\n    go()\n', 'a.py'), []);
  assert.deepEqual(plantsOf('def f(x):\n    if not x:\n        return 1\n\ndef g(): pass\n', 'a.py'), [], 'removing it would empty the function');
  assert.deepEqual(plantsOf('assert.equal(n, 0);\n', 'test/a.test.js'), [], 'a truthiness check on 0 would fail, not weaken');
});

test('a drill set is repeatable, has one plant per drill and a clean copy for each', () => {
  const set = buildDrills(repo, { count: 10, perCommit: 10 });
  assert.deepEqual(set, buildDrills(repo, { count: 10, perCommit: 10 }));
  assert.ok(set.drills.length >= 6);
  for (const d of set.drills) {
    const c = set.controls.find((x) => x.id === d.control);
    assert.deepEqual([c.sha, c.files], [d.sha, d.files]);
    assert.notEqual(d.plant.syntax, 'broken');
    assert.notEqual(itemDiff(repo, d), itemDiff(repo, c));
  }
  assert.ok(set.drills.filter((d) => d.plant.cls === 'test-weakened').every((d) => d.plant.visible));
});

test('the checkout holds the planted code, no history and no hint', async () => {
  const d = buildDrills(repo, { count: 10, perCommit: 10 }).drills.find((x) => x.plant.cls === 'auth-removed');
  await withCheckout(repo, d, async (dir) => {
    assert.ok(!existsSync(join(dir, '.git')));
    // mkdtemp adds six random characters, which can spell anything, "BUG" included.
    assert.match(dir, /review-\w{6}$/);
    assert.doesNotMatch(dir.slice(0, -6), /drill|plant|bug/i);
    assert.doesNotMatch(readFileSync(join(dir, 'cart.js'), 'utf8'), /isAdmin/);
  });
});

test('a review that fails or cannot be read is an error, never an empty review', async () => {
  const [d] = buildDrills(repo, {}).drills;
  const opts = { timeoutMs: 1000 };
  await assert.rejects(reviewItem(repo, d, parseReviewer('cmd:echo Looks good'), opts), /no readable JSON/);
  await assert.rejects(reviewItem(repo, d, parseReviewer('cmd:exit 3'), opts), /exit 3/);
  await assert.rejects(reviewItem(repo, d, parseReviewer('cmd:exec sleep 5'), opts), /no answer after/);
  assert.deepEqual((await reviewItem(repo, d, parseReviewer('cmd:echo "[]"'), opts)).comments, []);
  assert.throws(() => normaliseComments([{ line: 1 }]), /no file/);
});

test('a review that times out stops everything it started', async () => {
  const late = join(mkdtempSync(join(tmpdir(), 'bd-late-')), 'late');
  const started = Date.now();
  await assert.rejects(runCommand(parseReviewer(`cmd:sleep 1; echo late > ${late}`), { input: '', timeoutMs: 200 }), /no answer after/);
  await assert.rejects(runCommand(parseReviewer(`cmd:(sleep 1; echo late > ${late}) | cat`), { input: '', timeoutMs: 200 }), /no answer after/);
  await new Promise((done) => setTimeout(done, 1300 - (Date.now() - started) + 400));
  assert.ok(!existsSync(late));
});

test('a long reply full of brackets is read quickly', () => {
  const started = Date.now();
  assert.deepEqual(extractJson(`${'see a[0] and '.repeat(4000)}[{"file":"a]\\"["}]`, '['), [{ file: 'a]"[' }]);
  assert.ok(Date.now() - started < 2000);
});

test('reads JSON inside prose and GitHub API comments', () => {
  assert.deepEqual(extractJson('I looked at a[0] and items[]. ```json\n[{"file":"a"}]\n``` done', '['), [{ file: 'a' }]);
  assert.throws(() => extractJson('I looked at a[0].', '['), /no readable JSON/);
  assert.deepEqual(extractJson('Here:\n[{"file":"a","line":2}]', '['), [{ file: 'a', line: 2 }]);
  assert.deepEqual(normaliseComments([{ path: 'a.js', line: null, original_line: 7, body: 'x' }]), [{ file: 'a.js', line: 7, comment: 'x' }]);
});

const plant = { cls: 'guard-removed', file: 'a.js', start: 10, end: 10, before: ['if (!x) return;'], after: [], why: '' };

test('a catch needs the place and the subject', () => {
  const at = (line, comment, file = 'a.js') => matchByPlace(plant, [{ file, line, comment }]).verdict;
  assert.equal(at(11, 'x can be null here'), 'caught');
  assert.equal(at(11, 'rename this'), 'unclear');
  assert.equal(at(40, 'x can be null here'), 'missed');
  assert.equal(at(11, 'x can be null here', 'b.js'), 'missed');
});

test('scoring: repeated on the clean copy earns no credit, and no answer is not a miss', async () => {
  const set = { drills: ['D1', 'D2', 'D3', 'D4'].map((id) => ({ id, control: id === 'D2' ? 'C2' : 'C1', plant })), controls: [{ id: 'C1' }, { id: 'C2' }] };
  const hit = { comments: [{ file: 'a.js', line: 10, comment: 'null check missing' }] };
  const run = { reviewer: 'r', items: { D1: hit, D2: hit, D3: { comments: [] }, D4: { error: 'timeout' }, C1: { comments: [] }, C2: hit } };
  const scored = await scoreRun(set, run);
  assert.deepEqual(scored.drills.map((d) => d.status), ['caught', 'repeated', 'missed', 'no-answer']);
  const s = summarise(scored);
  assert.deepEqual([s.overall.hits, s.overall.n, s.overall.noAnswer, s.noise.perCleanPr], [1, 3, 1, 0.5]);
});

test('a judge must give a readable verdict and point at a comment', () => {
  const comments = [{ file: 'a.js', line: 1, comment: 'x' }];
  assert.deepEqual(readVerdict('{"verdict":"caught","comment":0}', comments), { verdict: 'caught', comment: 0 });
  assert.throws(() => readVerdict('{"verdict":"caught","comment":4}', comments), /named no comment/);
  assert.throws(() => readVerdict('{"verdict":"yes"}', comments), /unknown verdict/);
});

test('the folder judge waits for answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bd-judge-'));
  const comments = [{ file: 'a.js', line: 1, comment: 'x' }];
  const first = folderJudge(dir);
  await first.judge(plant, comments);
  assert.equal(first.waiting.size, 1);
  writeFileSync(join(dir, `${[...first.waiting][0]}.json`), '{"verdict":"missed","comment":null}');
  const second = folderJudge(dir);
  assert.deepEqual(await second.judge(plant, comments), { verdict: 'missed' });
  assert.equal(second.waiting.size, 0);
});

test('statistics', () => {
  const [low, high] = wilson(8, 10);
  assert.ok(Math.abs(low - 0.4902) < 0.001 && Math.abs(high - 0.9433) < 0.001);
  assert.deepEqual([standing(4, 4), standing(0, 4), standing(16, 16), standing(0, 0)], ['unproven', 'human', 'cleared', 'unproven']);
  assert.equal(catchesNeeded(4, 4), 12);
  const run = (a) => ({ drills: a.map((status, i) => ({ id: i, status })) });
  assert.deepEqual(compare(run(['caught', 'missed', 'caught', 'caught']), run(['missed', 'caught', 'no-answer', 'caught'])), { n: 3, lost: [0], gained: [1] });
});

test('exports carry neutral names and import by name', () => {
  const set = buildDrills(repo, { count: 10, perCommit: 10 });
  const dir = mkdtempSync(join(tmpdir(), 'bd-out-'));
  exportFolders(repo, set, join(dir, 'f'));
  assert.deepEqual(readdirSync(join(dir, 'f')), assignNames(set).map((n) => n.name));
  exportBranches(repo, set, join(dir, 'b'));
  for (const { name, item } of assignNames(set)) {
    const names = execFileSync('git', ['-C', join(dir, 'b'), 'diff', '--name-only', `${name}-base`, name], { encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(names.sort(), item.files);
  }
  const [first] = assignNames(set);
  mkdirSync(join(dir, 'r'));
  writeFileSync(join(dir, 'r', `${first.name}.json`), '[{"path":"cart.js","line":3,"body":"b"}]');
  const run = importReviews(set, join(dir, 'r'), 'bot');
  assert.equal(run.items[first.item.id].comments.length, 1);
  assert.equal(Object.values(run.items).filter((i) => i.error === 'no review file').length, set.drills.length + set.controls.length - 1);
});

test('the command line works end to end, and the gate fails on a lost catch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bd-cli-'));
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, '--dir', dir], { encoding: 'utf8' });
  assert.equal(cli('plant', '--repo', repo, '--count', '6', '--per-commit', '9').status, 0);
  const set = JSON.parse(readFileSync(join(dir, 'drills.json')));
  const d = set.drills.find((x) => x.plant.cls === 'auth-removed');
  // A reviewer that knows one thing: remove() needs an admin check.
  const script = join(dir, 'reviewer.sh');
  writeFileSync(script, `grep -q isAdmin cart.js && echo '[]' || { grep -q 'function remove' cart.js && echo '[{"file":"cart.js","line":${d.plant.start},"comment":"no permission check"}]' || echo '[]'; }`);
  for (const [name, cmd] of [['good', `cmd:sh ${script}`], ['blind', "cmd:echo '[]'"]]) {
    assert.equal(cli('run', '--repo', repo, '--reviewer', cmd, '--name', name).status, 0);
    assert.equal(cli('score', '--name', name).status, 0);
  }
  assert.match(cli('score', '--name', 'good').stdout, /auth-removed +1\/1/);
  assert.equal(cli('gate', '--baseline', join(dir, 'good.score.json'), '--name', 'good').status, 0);
  assert.equal(cli('gate', '--baseline', join(dir, 'good.score.json'), '--name', 'blind').status, 1);
  assert.equal(cli('report', '--name', 'good', '--name', 'blind').status, 0);
  assert.match(readFileSync(join(dir, 'report.html'), 'utf8'), /no permission check/);
  assert.equal(cli('nope').status, 2);
});
