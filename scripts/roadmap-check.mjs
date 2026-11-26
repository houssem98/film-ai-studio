#!/usr/bin/env node
// roadmap-check — the ledger is the graph: validate it, keep its mermaid block in sync, print the next task.
//   node scripts/roadmap-check.mjs [ledger] [--write-graph] [--self-check]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const TASK = /^- \[( |x)\] ([A-Z]\d+) · (.+?) · deps: (.+?) · gate: `(.+)`\s*$/;
const SUB = /^\s+- (files|esc|state|approved):\s*(.*)$/;
const GROUP = /^## ([A-Z]) · (.+)$/;
const BLOCK = /<!-- graph:begin -->[\s\S]*?<!-- graph:end -->/;

export function parse(text) {
  const tasks = [];
  const groups = [];
  let cur = null;
  for (const line of text.split('\n')) {
    const g = GROUP.exec(line);
    if (g) groups.push({ id: g[1], label: g[2], tasks: [] });
    if (line.startsWith('#')) cur = null;
    const m = TASK.exec(line);
    if (m) {
      cur = {
        done: m[1] === 'x', id: m[2], title: m[3], gate: m[5],
        deps: m[4] === '—' ? [] : m[4].split(/,\s*/),
        files: [], esc: null, state: null, approved: false,
      };
      tasks.push(cur);
      groups.at(-1)?.tasks.push(cur);
      continue;
    }
    const s = cur && SUB.exec(line);
    if (!s) continue;
    if (s[1] === 'files') cur.files = s[2].split(/,\s*/).filter(Boolean);
    else if (s[1] === 'approved') cur.approved = true;
    else cur[s[1]] = s[2];
  }
  return { tasks, groups };
}

export function check(tasks, exists = existsSync, read = (p) => readFileSync(p, 'utf8')) {
  const errs = [];
  const byId = new Map();
  for (const t of tasks) {
    if (byId.has(t.id)) errs.push(`${t.id}: duplicate id`);
    byId.set(t.id, t);
  }
  for (const t of tasks) {
    for (const d of t.deps) {
      if (!byId.has(d)) errs.push(`${t.id}: unknown dep ${d}`);
      else if (t.done && !byId.get(d).done) errs.push(`${t.id}: closed before its dep ${d}`);
    }
    if (t.done && (t.esc || t.gate === 'human') && !t.approved) errs.push(`${t.id}: closed without human approval`);
  }
  const seen = new Map();
  const visit = (id, trail) => {
    if (seen.get(id) === 'done') return;
    if (seen.get(id) === 'open') return void errs.push(`cycle: ${[...trail, id].join(' → ')}`);
    seen.set(id, 'open');
    for (const d of byId.get(id)?.deps ?? []) visit(d, [...trail, id]);
    seen.set(id, 'done');
  };
  for (const t of tasks) visit(t.id, []);
  for (const t of tasks.filter((x) => x.done)) {
    for (const f of t.files) {
      const [p, sym] = f.split('#');
      if (!exists(p)) errs.push(`${t.id}: missing ${p}`);
      else if (sym && !read(p).includes(sym)) errs.push(`${t.id}: ${p} has no "${sym}"`);
    }
  }
  return errs;
}

export function next(tasks) {
  const done = new Set(tasks.filter((t) => t.done).map((t) => t.id));
  const ready = tasks.filter((t) => !t.done && t.deps.every((d) => done.has(d)));
  const waiting = (t) => t.gate === 'human' || (t.state === 'escalated' && !t.approved);
  return { runnable: ready.filter((t) => !waiting(t)), human: ready.filter(waiting) };
}

export function mermaid(groups, tasks) {
  const { runnable, human } = next(tasks);
  const cls = (t) =>
    t.done ? 'done' : runnable.includes(t) ? 'next' : human.includes(t) ? 'human' : 'todo';
  const lines = ['```mermaid', 'flowchart TD'];
  for (const g of groups) {
    lines.push(`  subgraph ${g.id}["${g.label}"]`);
    for (const t of g.tasks) {
      const flag = t.esc || t.gate === 'human' ? ' ⚑' : '';
      lines.push(`    ${t.id}["${t.id} · ${t.title.replace(/"/g, "'")}${flag}"]:::${cls(t)}`);
    }
    lines.push('  end');
  }
  for (const t of tasks) for (const d of t.deps) lines.push(`  ${d} --> ${t.id}`);
  lines.push(
    '  classDef done fill:#166534,color:#fff',
    '  classDef next fill:#1d4ed8,color:#fff',
    '  classDef human fill:#b45309,color:#fff',
    '  classDef todo fill:#374151,color:#e5e7eb',
    '```',
  );
  return lines.join('\n');
}

function selfCheck() {
  const ok = (cond, msg) => {
    if (!cond) {
      console.error(`self-check FAIL: ${msg}`);
      process.exit(1);
    }
  };
  const fx = [
    '## A · demo',
    '- [x] A1 · one · deps: — · gate: `x`',
    '  - files: f.txt#sym',
    '- [ ] A2 · two · deps: A1 · gate: `x`',
    '- [ ] A3 · three · deps: A2, A9 · gate: `x`',
    '- [x] A4 · four · deps: A3 · gate: `x`',
    '- [ ] A5 · five · deps: A6 · gate: `x`',
    '- [ ] A6 · six · deps: A5 · gate: `x`',
    '- [ ] A7 · seven · deps: A1 · gate: `human`',
    '- [x] A8 · eight · deps: — · gate: `x`',
    '  - esc: rent a GPU',
  ].join('\n');
  const { tasks, groups } = parse(fx);
  const errs = check(tasks, (p) => p === 'f.txt', () => 'other');
  ok(tasks.length === 8 && groups[0].tasks.length === 8, 'every task parsed into its group');
  ok(errs.some((e) => e.startsWith('A1') && e.includes('sym')), 'closed task naming a missing symbol is drift');
  ok(errs.some((e) => e.includes('unknown dep A9')), 'unknown dep is drift');
  ok(errs.some((e) => e.includes('A4: closed before its dep A3')), 'closing before a dep is drift');
  ok(errs.some((e) => e.startsWith('cycle')), 'a cycle is drift');
  ok(errs.some((e) => e.startsWith('A8') && e.includes('approval')), 'closing an esc task unapproved is drift');
  const n = next(tasks);
  ok(n.runnable.map((t) => t.id).join() === 'A2', 'only A2 is runnable');
  ok(n.human.map((t) => t.id).join() === 'A7', 'human gate waits');
  console.log('roadmap-check self-check: 8 assertions passed');
  process.exit(0);
}

const args = process.argv.slice(2);
if (args.includes('--self-check')) selfCheck();

const file = args.find((a) => !a.startsWith('-')) ?? 'docs/CINEMA_ROADMAP.md';
let text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const { tasks, groups } = parse(text);
const block = `<!-- graph:begin -->\n${mermaid(groups, tasks)}\n<!-- graph:end -->`;
if (args.includes('--write-graph')) writeFileSync(file, (text = text.replace(BLOCK, block)));

const errs = check(tasks);
const found = text.match(BLOCK)?.[0];
if (!found) errs.push('graph block missing');
else if (found !== block) errs.push('graph stale: run with --write-graph');

const refs = tasks.flatMap((t) => t.files.map((f) => ({ f, done: t.done })));
const verified = refs.filter((r) => r.done);
console.log(
  `${tasks.filter((t) => t.done).length}/${tasks.length} tasks closed · ${verified.length}/${refs.length} file refs verified ` +
    `(${verified.filter((r) => r.f.includes('#')).length} with #symbol) · refs on open tasks unverified until closed`,
);
const { runnable, human } = next(tasks);
for (const t of runnable) console.log(`next: ${t.id} · ${t.title} · gate: ${t.gate}`);
for (const t of human) console.log(`awaiting human: ${t.id} · ${t.esc ?? 'human gate'}`);
if (!runnable.length && !human.length) {
  console.log(tasks.every((t) => t.done) ? 'ledger closed' : 'nothing ready: open tasks wait on unfinished deps');
}
for (const e of errs) console.error(`DRIFT ${e}`);
process.exit(errs.length ? 1 : 0);
