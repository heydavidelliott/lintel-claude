#!/usr/bin/env node
// Lintel's MCP server for Claude Code: the tools behind the `fix` skill.
//
// It reads the full data of a Lintel report (results.json, from "Download data
// (JSON)" on an unlocked report), traces each issue to the template in the code on
// this machine, and re-checks a page with axe. It sends nothing to Lintel and has
// no dependencies of its own; re-checking borrows Playwright and axe from the
// project, if it has them.
//
// Protocol: MCP over stdio, one JSON-RPC message per line.

import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { indexRepo, mapSources } from './source.mjs';

const VERSION = '0.1.0';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

let report = null; // { path, data }
const repoIndexes = new Map(); // root -> index

// ---------------------------------------------------------------- report

async function loadReport(path) {
  const full = resolve(path);
  const bytes = await readFile(full).catch(() => null);
  if (!bytes) throw new Error(`No file at ${full}.`);
  const text = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file isn’t a Lintel report’s data (it isn’t JSON).'); }
  if (!Array.isArray(data?.grouped?.issues)) {
    throw new Error('That file isn’t a Lintel report’s data. In Lintel, open the full report and use “Download data (JSON)” from its menu.');
  }
  report = { path: full, data };
  return data;
}

function needReport() {
  if (!report) throw new Error('No report open yet. Call open_report with the path to the report’s data file first.');
  return report.data;
}

function findIssue(id) {
  const data = needReport();
  const issue = data.grouped.issues.find((i) => i.ruleId === id);
  if (!issue) throw new Error(`No issue “${id}” in this report. Its issues: ${data.grouped.issues.map((i) => i.ruleId).join(', ')}.`);
  return issue;
}

const date = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : 'unknown date');
const likely = (i) => i.certainty !== 'definite';
const lines = (...xs) => xs.flat().filter((x) => x != null && x !== false).join('\n');

function reportSummary(data) {
  const m = data.meta ?? {};
  const p = m.platform;
  const platform = p ? `${p.name}${p.builder ? ` with ${p.builder.name}` : ''} (${p.confidence ?? 'detected'} confidence)` : 'not detected';
  const issues = data.grouped.issues;
  return lines(
    `Lintel report for ${data.site}, tested ${date(data.finishedAt ?? data.startedAt)} against WCAG 2.2 A and AA.`,
    `Pages tested: ${data.grouped.pageCount ?? data.pages?.length ?? '?'}. Platform: ${platform}.`,
    `${issues.length} issues, most important first. "id" is what the other tools take.`,
    '',
    ...issues.map((i, n) => `${n + 1}. [${i.ruleId}] ${i.impact}${likely(i) ? ', LIKELY (a heuristic: confirm by hand)' : ''}: ${i.title}. ${i.pages?.length ?? 0} pages, ${i.instances ?? '?'} instances${i.templateLevel ? ', on most pages (probably a shared template)' : ''}. Who fixes it: ${i.owner ?? 'unknown'}.`),
    '',
    data.needsReview?.length ? `Also ${data.needsReview.length} things axe couldn’t decide; they need a person, not a code change.` : null,
    'Automated testing finds only part of the problems a site can have. Nothing here shows a site meets WCAG.',
  );
}

function issueDetail(i) {
  const data = needReport();
  return lines(
    `[${i.ruleId}] ${i.title}`,
    `Impact: ${i.impact}. Certainty: ${likely(i) ? 'likely. This is a heuristic check: look at each example yourself and skip any that aren’t real problems.' : 'definite (axe).'}`,
    i.wcag?.length ? `WCAG: ${i.wcag.join(', ')}.` : null,
    i.who ? `Who it affects: ${i.who}` : null,
    `How to fix: ${i.fix}`,
    i.cms ? `Where to fix it in ${i.cmsPlatform ?? data.meta?.platform?.name ?? 'the platform'}: ${i.cms}` : null,
    i.helpUrl ? `Rule reference: ${i.helpUrl}` : null,
    `Found on ${i.pages?.length ?? 0} pages, ${i.instances ?? '?'} instances, ${i.distinctElements ?? '?'} distinct elements${i.templateLevel ? '; some appear on most pages, so a shared template is likely' : ''}.`,
    i.sources?.length ? `Traced in the report: ${i.sources.map((s) => `${s.file}:${s.lines.join(',')}`).join('; ')}` : null,
    '',
    'Examples (the failing element as the browser saw it):',
    ...(i.examples ?? []).slice(0, 10).map((e, n) => lines(
      `${n + 1}. ${e.target}`,
      `   HTML: ${(e.html ?? '').slice(0, 1500)}`,
      e.summary ? `   Why: ${e.summary.replace(/\s+/g, ' ').slice(0, 600)}` : null,
      `   On ${e.pageCount ?? e.pages?.length ?? '?'} pages, e.g. ${(e.pages ?? []).slice(0, 3).join(' ')}`,
    )),
    '',
    `Pages (first 15 of ${i.pages?.length ?? 0}): ${(i.pages ?? []).slice(0, 15).join(' ')}`,
  );
}

async function trace(i, root) {
  const dir = resolve(root || process.cwd());
  let index = repoIndexes.get(dir);
  if (!index) {
    index = await indexRepo(dir);
    repoIndexes.set(dir, index);
  }
  const copy = { examples: i.examples ?? [] };
  mapSources(index, [copy]);
  if (!index.files.length) return `No template files found under ${dir}. Is this the site’s code?`;
  if (!copy.sources?.length) {
    return lines(
      `No template under ${dir} contains these elements (${index.files.length} template files searched).`,
      'That usually means the text or markup comes from the CMS’s content (the database) or a plugin, not this code.',
      i.cms ? `Where to fix it instead: ${i.cms}` : null,
      'It can also mean the markup is built at runtime: search for distinctive class names from the examples.',
    );
  }
  return lines(
    `Most likely files under ${dir}, best first (matched on distinctive pieces of the failing elements):`,
    ...copy.sources.map((s) => `- ${s.file} lines ${s.lines.join(', ')} (matched: ${s.matched.map((m) => JSON.stringify(m)).join(', ')})`),
    'This is a match on text and attributes, not proof: open the file and confirm it renders the element.',
  );
}

// ---------------------------------------------------------------- re-check

async function importFrom(name) {
  for (const base of [join(process.cwd(), 'noop.js'), import.meta.filename]) {
    try {
      const path = createRequire(base).resolve(name);
      return await import(pathToFileURL(path).href);
    } catch { /* try the next place */ }
  }
  return null;
}

async function checkPage(url, rules) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`Not a URL: ${url}`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https pages can be checked.');
  const pw = await importFrom('playwright');
  const axe = await importFrom('@axe-core/playwright');
  if (!pw || !axe) {
    return lines(
      'Re-checking needs Playwright and axe, and this project doesn’t have them.',
      'To add them as dev dependencies: npm install -D playwright @axe-core/playwright && npx playwright install chromium',
      'Ask before installing. Without them, a Lintel re-test of the site is the check.',
    );
  }
  const custom = (rules ?? []).filter((r) => /^(kb|content)-/.test(r));
  const axeRules = (rules ?? []).filter((r) => !/^(kb|content)-/.test(r));
  const chromium = pw.chromium ?? pw.default?.chromium;
  const AxeBuilder = axe.AxeBuilder ?? axe.default;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(u.href, { waitUntil: 'load', timeout: 45_000 });
    const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    const wanted = axeRules.length ? result.violations.filter((v) => axeRules.includes(v.id)) : result.violations;
    const clear = axeRules.filter((r) => !wanted.some((v) => v.id === r));
    return lines(
      `axe ${result.testEngine?.version ?? ''} on ${u.href}, WCAG 2.2 A and AA rules:`,
      clear.length ? `No longer found on this page: ${clear.join(', ')}.` : null,
      wanted.length ? 'Still failing:' : axeRules.length ? null : 'No axe failures on this page.',
      ...wanted.map((v) => lines(
        `- [${v.id}] ${v.help}: ${v.nodes.length} element(s)`,
        ...v.nodes.slice(0, 5).map((n) => `    ${n.target.flat().join(' ')}  ${(n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 300)}`),
      )),
      custom.length ? `Not checked here: ${custom.join(', ')} come from Lintel’s own keyboard and content checks. A Lintel re-test covers them.` : null,
      'This checks one page with automated rules. It doesn’t show the site meets WCAG.',
    );
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------- MCP

const TOOLS = [
  {
    name: 'open_report',
    description: 'Open a Lintel report’s full data (the JSON from “Download data (JSON)” on an unlocked report, or results.json / results.json.gz from the Lintel CLI) and list its issues, most important first.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Path to the report data file.' } }, required: ['path'] },
    run: async ({ path }) => reportSummary(await loadReport(path)),
  },
  {
    name: 'get_issue',
    description: 'Everything the report knows about one issue: how to fix it, where to fix it on the site’s platform, the failing elements’ HTML and the pages they’re on.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The issue id from open_report, e.g. color-contrast.' } }, required: ['id'] },
    run: async ({ id }) => issueDetail(findIssue(id)),
  },
  {
    name: 'trace_issue',
    description: 'Find the template files in the site’s code on this machine that most likely render an issue’s failing elements. Reads local files only.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The issue id.' },
        root: { type: 'string', description: 'The site’s code folder. Default: the current working directory.' },
      },
      required: ['id'],
    },
    run: async ({ id, root }) => trace(findIssue(id), root),
  },
  {
    name: 'check_page',
    description: 'Run axe (WCAG 2.2 A and AA) on one page, usually the local development copy after a fix, and say which of the given rules still fail. Needs Playwright and @axe-core/playwright in the project.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The page to check, e.g. http://localhost:3000/about' },
        rules: { type: 'array', items: { type: 'string' }, description: 'Issue ids to check. Default: report every axe failure.' },
      },
      required: ['url'],
    },
    run: async ({ url, rules }) => checkPage(url, rules),
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });

  if (method === 'initialize') {
    return reply({
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'lintel', version: VERSION },
      instructions: 'Tools for fixing the issues in a Lintel accessibility report in the site’s own code. Open the report first. Draft each change for the person to approve; never say a site is compliant.',
    });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) return fail(-32602, `Unknown tool: ${params?.name}`);
    try {
      return reply({ content: [{ type: 'text', text: await tool.run(params.arguments ?? {}) }] });
    } catch (err) {
      return reply({ content: [{ type: 'text', text: err.message }], isError: true });
    }
  }
  if (method?.startsWith('notifications/')) return;
  return fail(-32601, `Method not found: ${method}`);
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    handle(msg).catch((err) => msg.id !== undefined && send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: err.message } }));
  }
});
