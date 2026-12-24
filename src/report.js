import { CLASSES } from './plants.js';
import { BAR, catchesNeeded, summarise } from './stats.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (x) => `${Math.round(x * 100)}%`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const STATUS = {
  caught: 'Caught',
  missed: 'Missed',
  unclear: 'Unclear',
  repeated: 'Said on the clean copy too',
  'no-answer': 'No answer',
};
const STANDING = { cleared: 'Cleared', human: 'Keep a person', unproven: 'Not proven' };

const CSS = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#0e0e0e);--ink:light-dark(#000,#f4f4f4);--red:light-dark(#e4002b,#ff3b52);--grey:light-dark(#6a6a6a,#a5a5a5);--rule:light-dark(#d9d9d9,#333);--soft:light-dark(#f3f3f3,#1b1b1b)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Archivo,Helvetica,Arial,sans-serif;overflow-x:clip}
main{max-width:1240px;margin:auto;padding:0 max(16px,4vw) 64px}
header{border-top:14px solid var(--red);padding:28px 0 8px}
h1{font-size:clamp(32px,5vw,52px);line-height:1.05;margin:0 0 12px;max-width:26ch;font-weight:800;text-wrap:balance}
h2{font-size:25px;line-height:1.15;margin:52px 0 6px;padding-top:12px;border-top:4px solid var(--ink);font-weight:800}
p{max-width:68ch;margin:8px 0}
.board{display:grid;gap:26px;margin:28px 0 8px}
.lane{display:grid;grid-template-columns:minmax(150px,220px) minmax(0,1fr);gap:20px;align-items:center;border-top:2px solid var(--ink);padding-top:14px}
.lane b{display:block;font-size:clamp(44px,7vw,76px);line-height:.95;font-weight:800;font-variant-numeric:tabular-nums}
.lane small,.note{color:var(--grey);font-size:14px}
.groups{display:flex;flex-wrap:wrap;gap:14px 18px}
.group span{display:block;font-size:13px;margin-bottom:5px}
.cells{display:flex;gap:4px}
.cell{width:26px;height:34px;border:2px solid var(--ink);display:grid;place-items:center;color:var(--ink);text-decoration:none;font-weight:800;font-size:15px}
.cell.caught{background:var(--ink)}
.cell.missed{background:var(--red);border-color:var(--red);color:var(--bg)}
.cell.no-answer{border-style:dashed}
.key{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:14px;padding:0;list-style:none}
.key li{display:flex;gap:8px;align-items:center}.key .cell{width:17px;height:22px;font-size:13px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;margin-top:14px}
th,td{text-align:left;padding:10px 14px 10px 0;border-bottom:1px solid var(--rule);vertical-align:top}
th{font-size:14px;border-bottom:2px solid var(--ink)}
td strong.human{color:var(--red)}
details{border-bottom:1px solid var(--rule)}
summary{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:12px;padding:12px 0;cursor:pointer;min-height:44px}
summary i{font-style:normal;font-size:14px;color:var(--grey)}
summary i em{font-style:normal;color:var(--red);font-weight:700}
summary:focus-visible,.cell:focus-visible{outline:3px solid var(--red);outline-offset:2px}
.body{padding:0 0 20px 56px}
pre{background:var(--soft);padding:12px 14px;margin:10px 0;overflow-x:auto;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace}
pre del,pre ins{text-decoration:none;display:block}pre del{color:var(--red)}
@media(max-width:600px){.lane{grid-template-columns:1fr;gap:10px}summary{grid-template-columns:38px minmax(0,1fr)}summary i{grid-column:2}.body{padding-left:0}table{font-size:14px}}
`;

const cell = (d) => `<a class="cell ${d.status}" href="#${esc(d.id)}" title="${esc(`${d.id}: ${STATUS[d.status]}`)}" aria-label="${esc(`${d.id}: ${STATUS[d.status]}`)}">${{ missed: '×', unclear: '?', repeated: '=', 'no-answer': '' }[d.status] ?? ''}</a>`;

function lane({ scored }, s) {
  const groups = Object.keys(s.byClass).map((cls) => `<div class="group"><span>${esc(cls.replace('-', ' '))}</span><div class="cells">${scored.drills.filter((d) => d.cls === cls).map(cell).join('')}</div></div>`).join('');
  const { hits, n, interval, noAnswer } = s.overall;
  return `<section class="lane"><div><b>${hits}/${n}</b>${esc(scored.reviewer)}<br><small>${n ? `Likely range ${pct(interval[0])} to ${pct(interval[1])}` : 'No answers'}${noAnswer ? `. ${plural(noAnswer, 'drill')} without an answer, not counted` : ''}</small></div><div class="groups">${groups}</div></section>`;
}

function standingCell(r) {
  if (!r) return '<td></td>';
  const more = r.standing === 'unproven' ? `<br><span class="note">${plural(catchesNeeded(r.hits, r.n), 'more catch', 'more catches')} in a row would clear it</span>` : '';
  return `<td><strong class="${r.standing}">${STANDING[r.standing]}</strong><br>${r.hits} of ${r.n}${more}</td>`;
}

function drillEntry(d, entries) {
  const p = d.plant;
  const rows = entries.map(({ scored, run }) => ({ scored, row: scored.drills.find((x) => x.id === d.id), comments: run.items[d.id]?.comments ?? [] }));
  const says = rows.map(({ scored, row, comments }) => {
    const c = comments[row.comment];
    const other = row.status === 'missed' && comments.length ? ` It left ${plural(comments.length, 'comment')} on other things.` : '';
    return `<p><strong>${esc(scored.reviewer)}: ${STATUS[row.status]}.</strong>${c ? ` ${esc(c.comment)} <span class="note">(${esc(c.file)}${c.line ? `:${c.line}` : ''})</span>` : other}</p>`;
  }).join('');
  const marks = rows.map(({ scored, row }) => `${esc(scored.reviewer)}: ${row.status === 'caught' ? 'caught' : `<em>${STATUS[row.status].toLowerCase()}</em>`}`).join('<br>');
  return `<details id="${esc(d.id)}"><summary><strong>${esc(d.id)}</strong><span>${esc(CLASSES[p.cls])}<br><span class="note">${esc(d.title)}</span></span><i>${marks}</i></summary><div class="body">
<p>${esc(p.why)} ${p.visible ? 'The diff shows the change.' : 'The mistake is in new code, so the diff shows nothing being removed.'}</p>
<p class="note">${esc(p.file)}:${p.start}</p>
<pre>${p.before.map((l) => `<del>- ${esc(l)}</del>`).join('')}${p.after.map((l) => `<ins>+ ${esc(l)}</ins>`).join('')}</pre>
${says}</div></details>`;
}

export function reportHtml(set, entries) {
  const sums = entries.map((e) => summarise(e.scored));
  const classes = Object.keys(CLASSES).filter((c) => sums.some((s) => s.byClass[c]));
  const missedByAll = set.drills.filter((d) => entries.every((e) => e.scored.drills.find((x) => x.id === d.id).status !== 'caught'));
  const title = entries.length === 1
    ? `${entries[0].scored.reviewer} caught ${sums[0].overall.hits} of ${sums[0].overall.n} planted bugs`
    : `${entries.length} reviewers, ${set.drills.length} planted bugs: ${plural(missedByAll.length, 'bug')} got past ${entries.length === 2 ? 'both' : 'all of them'}`;
  const heads = entries.map((e) => `<th>${esc(e.scored.reviewer)}</th>`).join('');
  const share = (r) => (r.n ? `${r.hits} of ${r.n}` : 'none');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>BugDrill report</title>
<meta name="claude:search" content="A BugDrill report: how many bugs planted in past pull requests an AI code reviewer caught, shown as a board of caught and missed drills, with a table of which kinds of change it can be trusted on and each planted bug beside the reviewer's comment.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;700;800&display=swap">
<style>${CSS}</style></head><body><main>
<header><h1>${esc(title)}</h1>
<p>Each drill is a real past pull request with one realistic bug added. The reviewer was not told. It also reviewed the same pull requests without the bug.</p></header>
<div class="board">${entries.map((e, i) => lane(e, sums[i])).join('')}</div>
<ul class="key">${Object.entries(STATUS).filter(([k]) => entries.some((e) => e.scored.drills.some((d) => d.status === k))).map(([k, v]) => `<li>${cell({ id: '', status: k }).replace(/^<a [^>]*>/, `<span class="cell ${k}">`).replace('</a>', '</span>')}${v}</li>`).join('')}</ul>

<h2>Where it can approve alone</h2>
<p>A kind of change is cleared when the evidence puts the catch rate above ${pct(BAR)} with 95% confidence. That takes 16 catches in a row, so a small set can rule a reviewer out but can't clear it.</p>
<div class="scroll"><table><thead><tr><th>Kind of bug</th>${heads}</tr></thead><tbody>
${classes.map((c) => `<tr><td>${esc(CLASSES[c])}</td>${sums.map((s) => standingCell(s.byClass[c])).join('')}</tr>`).join('\n')}
</tbody></table></div>

<h2>What else to weigh</h2>
<div class="scroll"><table><thead><tr><th></th>${heads}</tr></thead><tbody>
<tr><td>Comments per clean pull request</td>${sums.map((s) => `<td>${s.noise.n ? s.noise.perCleanPr.toFixed(1) : 'not run'}</td>`).join('')}</tr>
<tr><td>Clean pull requests left without a comment</td>${sums.map((s) => `<td>${s.noise.quiet} of ${s.noise.n}</td>`).join('')}</tr>
<tr><td>Caught when the diff shows the change</td>${sums.map((s) => `<td>${share(s.visible)}</td>`).join('')}</tr>
<tr><td>Caught when the bug is hidden in new code</td>${sums.map((s) => `<td>${share(s.hidden)}</td>`).join('')}</tr>
</tbody></table></div>
<p class="note">Comments on clean pull requests are not all false alarms: the original code can have real problems of its own.</p>

<h2>Every drill</h2>
${set.drills.map((d) => drillEntry(d, entries)).join('\n')}

<h2>How to read this</h2>
<p>A catch means a comment that would lead a developer to the planted bug. A comment the reviewer also makes on the clean copy earns no credit. A review that failed is left out, never counted as clean. Catches were decided by: ${esc([...new Set(entries.map((e) => e.scored.judge))].join(', '))}.</p>
<p>Planted bugs are simpler than many real ones, and some removed checks may matter little in practice. If the repository is public, a model may have seen the original code. Compare reviewers on the same drills, and don't treat the rate as the share of all bugs they would find.</p>
<p class="note">Commit ${esc(set.head.slice(0, 10))}, seed ${esc(set.seed)}, ${plural(set.drills.length, 'drill')}, ${plural(set.controls.length, 'clean copy', 'clean copies')}.</p>
</main><script>{const open=()=>{const d=document.getElementById(location.hash.slice(1));if(d?.tagName==='DETAILS'){d.open=true;d.scrollIntoView()}};addEventListener('hashchange',open);open()}</script></body></html>
`;
}
