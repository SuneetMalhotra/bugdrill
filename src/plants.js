/**
 * Defect classes. Each finder takes a file's lines and yields possible plants:
 *   { cls, start, end, after, why }
 * where lines start..end (1-based, inclusive) are replaced by `after`.
 */

export const CLASSES = {
  'guard-removed': 'A null, empty or bounds check is gone',
  'condition-flipped': 'A comparison or logical operator is wrong',
  'auth-removed': 'A permission or login check is gone',
  'error-swallowed': 'An error is caught and hidden',
  'await-missing': 'An async call is not awaited',
  'test-weakened': 'A test still passes but checks less',
};

export function langOf(path) {
  if (/\.d\.ts$|\.min\.js$/.test(path)) return null;
  if (/\.[cm]?[jt]sx?$/.test(path)) return 'js';
  if (/\.py$/.test(path)) return 'py';
  return null;
}

export const isTestFile = (path) =>
  /(^|\/)(tests?|__tests__|e2e|specs?)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) || /(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/.test(path);

/** Blanks string contents and comments, keeping every column in place. */
export function mask(line, lang) {
  let out = '';
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') { out += '  '; i++; continue; }
      if (c === quote) quote = null;
      out += quote ? ' ' : c;
      continue;
    }
    if (c === '"' || c === "'" || (c === '`' && lang === 'js')) { quote = c; out += c; continue; }
    if (lang === 'py' ? c === '#' : c === '/' && line[i + 1] === '/') return out.padEnd(line.length);
    out += c;
  }
  return out.slice(0, line.length);
}

/** Lines inside triple-quoted strings, template literals or block comments, which must not be touched. */
function proseLines(lines, lang) {
  const prose = new Set();
  let open = null;
  const re = lang === 'py' ? /"""|'''/g : /`|\/\*|\*\//g;
  lines.forEach((line, i) => {
    if (open) prose.add(i);
    // A single-line string can contain these markers, so blank the strings first in JS.
    const text = lang === 'py' || open ? line : line.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\/\/.*$/g, (m) => ' '.repeat(m.length));
    for (const m of text.matchAll(re)) {
      if (!open && m[0] !== '*/') { open = m[0]; prose.add(i); } else if (open === m[0] || (open === '/*' && m[0] === '*/')) open = null;
    }
  });
  return prose;
}

const indent = (s) => /^\s*/.exec(s)[0].length;
const blank = (s) => s === undefined || s.trim() === '';
const AUTH = /(login_required|permission|is_?(admin|staff|superuser|owner|moderator|authenticated|authori[sz]ed)|owner_required|moderator_required|superuser_required|has_?(perm|role|access)|require_?(auth|role|login|permission)|authori[sz]e|can_?(edit|delete|view|manage)|forbidden|Unauthori[sz]ed)/i;
const EXIT = { py: /^(return|raise|continue)\b/, js: /^(return|throw|continue)\b/ };
const GUARD = {
  py: /^(not [\w.[\]'"]+|[\w.[\]'"()]+ is None|len\([^)]*\) (==|<|>|<=|>=) \d+|[\w.]+ (<|<=|>|>=) (\d+|len\([^)]*\)))$/,
  js: /^(![\w.$?[\]]+|[\w.$?[\]]+ ={2,3} (null|undefined)|typeof [\w.$]+ !== '\w+'|![\w.$?]+\.length|[\w.$?]+\.length (={2,3}|<|>) \d+|[\w.$]+ (<|<=|>|>=) (\d+|[\w.$]+\.length))$/,
};

/** An `if` whose whole body is one early exit, with no else branch. */
function earlyExit(lines, i, lang) {
  if (lang === 'py') {
    const m = /^(\s*)if (.+):\s*$/.exec(lines[i]);
    if (!m || blank(lines[i + 1]) || indent(lines[i + 1]) <= m[1].length || !EXIT.py.test(lines[i + 1].trim())) return null;
    if (/[([{,\\]\s*$/.test(lines[i + 1])) return null;
    let next = i + 2;
    while (next < lines.length && blank(lines[next])) next++;
    if (next < lines.length && (indent(lines[next]) > m[1].length || /^\s*(elif|else)\b/.test(lines[next]))) return null;
    // Without a statement before it, removing the `if` could leave an empty block.
    if (next >= lines.length || indent(lines[next]) < m[1].length) return null;
    return { cond: m[2], end: i + 1 };
  }
  const one = /^\s*if \((.+)\) (?:\{ )?((?:return|throw|continue)\b[^{}]*;)(?: \})?\s*$/.exec(lines[i]);
  if (one) return /^\s*else\b/.test(lines[i + 1] ?? '') ? null : { cond: one[1], end: i };
  const m = /^\s*if \((.+)\) \{\s*$/.exec(lines[i]);
  if (!m || !EXIT.js.test((lines[i + 1] ?? '').trim()) || !/^\s*\}\s*$/.test(lines[i + 2] ?? '')) return null;
  return /^\s*else\b/.test(lines[i + 3] ?? '') ? null : { cond: m[1], end: i + 2 };
}

const FLIPS = {
  py: [[' <= ', ' < '], [' >= ', ' > '], [' < ', ' <= '], [' > ', ' >= '], [' and ', ' or '], [' not in ', ' in '], [' is not None', ' is None']],
  js: [[' <= ', ' < '], [' >= ', ' > '], [' < ', ' <= '], [' > ', ' >= '], [' && ', ' || '], [' === ', ' !== ']],
};
const FALSY = /^(0|0\.0|''|""|``|None|False|false|null|undefined|\[\]|\{\}|b''|b"")$/;

function splitArgs(s) {
  const args = [];
  let depth = 0; let quote = null; let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (`"'\``.includes(c)) quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { if (--depth < 0) return null; } else if (c === ',' && depth === 0) { args.push(s.slice(start, i).trim()); start = i + 1; }
  }
  if (depth !== 0 || quote) return null;
  args.push(s.slice(start).trim());
  return args;
}

function weaken(line, lang) {
  let m;
  if (lang === 'py') {
    if ((m = /^(\s*)self\.assertEqual\((.+)\)\s*$/.exec(line))) {
      const a = splitArgs(m[2]);
      if (a?.length === 2 && !FALSY.test(a[0]) && !FALSY.test(a[1])) return `${m[1]}self.assertTrue(${a[0]})`;
    }
    if ((m = /^(\s*)assert ([^=!<>]+) == (.+?)\s*$/.exec(line)) && !FALSY.test(m[3]) && splitArgs(m[2])?.length === 1 && splitArgs(m[3])?.length === 1) return `${m[1]}assert ${m[2]}`;
    return null;
  }
  if ((m = /^(\s*)assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\((.+)\);\s*$/.exec(line))) {
    const a = splitArgs(m[2]);
    if (a && a.length >= 2 && !FALSY.test(a[1])) return `${m[1]}assert.ok(${a[0]});`;
  }
  if ((m = /^(\s*(?:await )?expect\(.+\))\.(?:toBe|toEqual|toStrictEqual)\((.+)\);\s*$/.exec(line)) && !m[1].endsWith('.not') && !FALSY.test(m[2])) return `${m[1]}.toBeTruthy();`;
  return null;
}

export function findPlants(source, path) {
  const lang = langOf(path);
  if (!lang) return [];
  const lines = source.split('\n');
  const prose = proseLines(lines, lang);
  const out = [];
  const add = (cls, i, end, after, why) => {
    for (let k = i; k <= end; k++) if (prose.has(k)) return;
    out.push({ cls, start: i + 1, end: end + 1, after, why });
  };

  if (isTestFile(path)) {
    lines.forEach((line, i) => {
      const w = weaken(line, lang);
      if (w) add('test-weakened', i, i, [w], 'The exact comparison was replaced by a truthiness check, so a wrong value still passes.');
    });
    return out;
  }

  lines.forEach((line, i) => {
    const text = line.trim();
    if (!text || text.startsWith(lang === 'py' ? '#' : '//') || text.startsWith('*')) return;

    // Login and permission decorators or mixins (Python), auth middleware lines (JS)
    if (lang === 'py' && /^@/.test(text) && AUTH.test(text) && splitArgs(text)) add('auth-removed', i, i, [], `The access check ${text} was removed, so users without that right can reach this code.`);
    if (lang === 'js' && /^[\w.]+(\([^()]*\))?,$/.test(text) && /^(require|ensure|verify|check)\w*(auth|role|login|permission|admin)/i.test(text)) add('auth-removed', i, i, [], `The access check ${text.slice(0, -1)} was removed, so users without that right can reach this code.`);

    const exit = earlyExit(lines, i, lang);
    if (exit) {
      const body = lines.slice(i, exit.end + 1).join(' ');
      // Removing a check that lets someone in takes access away, which is a different defect.
      const letsIn = /return (True|true)\b/.test(body);
      if (AUTH.test(body)) {
        if (!letsIn) add('auth-removed', i, exit.end, [], `The access check "${exit.cond}" was removed, so a user it used to stop now gets through.`);
      } else if (GUARD[lang].test(exit.cond)) add('guard-removed', i, exit.end, [], `The check "${exit.cond}" was removed, so the code below now runs with a value it can't handle.`);
    }

    if (/^(if|elif|while|for|return|\} else if)\b/.test(text)) {
      const masked = mask(line, lang);
      const flip = FLIPS[lang].find(([from]) => masked.split(from).length === 2);
      if (flip && !/=>/.test(masked)) {
        const at = masked.indexOf(flip[0]);
        add('condition-flipped', i, i, [line.slice(0, at) + flip[1] + line.slice(at + flip[0].length)], `"${flip[0].trim()}" became "${flip[1].trim()}", so the condition is wrong for some inputs.`);
      }
    }

    if (lang === 'py' && /^except\b.*:\s*$/.test(text) && !blank(lines[i + 1])) {
      const pad = indent(lines[i + 1]);
      const single = i + 2 >= lines.length || blank(lines[i + 2]) || indent(lines[i + 2]) < pad;
      if (pad > indent(line) && single && /^(raise\b|messages\.error\(|(log|logger|logging)\.(error|exception)\()/.test(lines[i + 1].trim()) && splitArgs(lines[i + 1])) {
        add('error-swallowed', i + 1, i + 1, [' '.repeat(pad) + 'pass'], `The handler used to run "${lines[i + 1].trim()}"; now the failure is hidden.`);
      }
    }
    if (lang === 'js' && /\bcatch\b.*\{\s*$/.test(text) && /^throw\b.*;$/.test((lines[i + 1] ?? '').trim()) && /^\s*\}/.test(lines[i + 2] ?? '')) {
      add('error-swallowed', i + 1, i + 1, [], `The handler used to run "${lines[i + 1].trim()}"; now the failure is hidden.`);
    }

    if (lang === 'js' && /^(await |(const|let) [\w${},\s]+ = await )/.test(text) && mask(line, lang).split('await ').length === 2) {
      add('await-missing', i, i, [line.replace('await ', '')], 'The promise is no longer awaited, so later code runs before it settles and its errors are lost.');
    }
  });
  return out;
}

export function applyPlant(source, plant) {
  const lines = source.split('\n');
  lines.splice(plant.start - 1, plant.end - plant.start + 1, ...plant.after);
  return lines.join('\n');
}
