// Points each issue at the file in the site's own code that most likely renders it.
// No AI: it pulls distinctive pieces out of the failing element's HTML (id, classes,
// aria-label, href, text) and finds the template that contains the most of them,
// weighting rare pieces above common ones.
//
// The code is read on this machine only. Nothing is uploaded.
//
// A miss is information too: alt text or link text that matches no template usually
// lives in the CMS's content (the database), not the code.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';

const TEMPLATE_EXT = new Set([
  '.html', '.htm', '.twig', '.php', '.liquid', '.astro', '.jsx', '.tsx', '.vue', '.svelte',
  '.njk', '.hbs', '.erb', '.ejs', '.pug', '.md', '.mdx', '.cshtml', '.razor',
]);
const SKIP_DIRS = new Set([
  'node_modules', 'vendor', '.git', 'dist', 'build', 'storage', '.next', '.astro', '.nuxt',
  '.svelte-kit', 'cache', 'coverage', 'reports', '.cache', 'tmp', 'logs', 'uploads',
]);
// Project docs quote markup but never render it.
const DOC_FILE = /^(readme|changelog|claude|agents|license|contributing|security)\b/i;
const MAX_FILES = 8000;
const MAX_BYTES = 400_000;

async function listTemplates(root) {
  const out = [];
  async function walk(dir) {
    if (out.length >= MAX_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.') && e.name !== '.') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !(e.name === 'build' && dir.endsWith('public'))) await walk(p);
      } else if (e.isFile() && !DOC_FILE.test(e.name) && (TEMPLATE_EXT.has(extname(e.name)) || e.name.endsWith('.antlers.html') || e.name.endsWith('.blade.php'))) {
        out.push(p);
      }
    }
  }
  await walk(root);
  return out;
}

// Distinctive pieces of an element's HTML, strongest first.
export function tokensFrom(html) {
  const open = (html.match(/^<[^>]+>/) ?? [html])[0];
  const tokens = [];
  const attr = (name) => [...open.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'gi'))].map((m) => m[1]);

  for (const v of attr('id')) tokens.push({ t: v, w: 3, kind: 'id' });
  for (const name of ['aria-label', 'name', 'for', 'placeholder', 'alt', 'title']) {
    for (const v of attr(name)) tokens.push({ t: v, w: 2.5, kind: name });
  }
  for (const v of attr('href')) {
    let path = v;
    try { path = new URL(v, 'https://x.invalid').pathname; } catch { /* keep raw */ }
    if (path.length > 3) tokens.push({ t: path, w: 1.5, kind: 'href' });
  }
  // An image's file path, for images with nothing else to go on (no alt, no class).
  for (const v of attr('src')) {
    let path = v;
    try { path = new URL(v, 'https://x.invalid').pathname; } catch { /* keep raw */ }
    if (path.length > 3 && !path.startsWith('/data:')) tokens.push({ t: path, w: 1.5, kind: 'src' });
  }
  for (const v of attr('class')) {
    for (const c of v.split(/\s+/)) tokens.push({ t: c, w: 1, kind: 'class' });
  }
  for (const m of open.matchAll(/\s(data-[a-z0-9-]+)/gi)) tokens.push({ t: m[1], w: 1, kind: 'data' });

  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length >= 3 && text.length <= 60) tokens.push({ t: text, w: 2.5, kind: 'text' });

  const seen = new Set();
  return tokens.filter(({ t }) => {
    if (t.length < 3 || /^\d+$/.test(t) || seen.has(t)) return false;
    seen.add(t);
    return true;
  });
}

export async function indexRepo(root) {
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`Code folder not found: ${root}`);
  const files = [];
  for (const p of await listTemplates(root)) {
    const s = await stat(p).catch(() => null);
    if (!s || s.size > MAX_BYTES) continue;
    const text = await readFile(p, 'utf8').catch(() => null);
    if (text != null) files.push({ path: relative(root, p), text });
  }
  return { root, files };
}

function locate(index, html) {
  const tokens = tokensFrom(html);
  if (!tokens.length) return [];
  const n = index.files.length || 1;
  // Rarer tokens count for more (a class on every page says little).
  const weighted = tokens
    .map((tk) => {
      const df = index.files.reduce((c, f) => c + (f.text.includes(tk.t) ? 1 : 0), 0);
      return { ...tk, df, idf: df ? Math.log(1 + n / df) : 0 };
    })
    .filter((tk) => tk.df > 0 && tk.df <= Math.max(3, n * 0.2));

  const candidates = [];
  for (const f of index.files) {
    const hits = weighted.filter((tk) => f.text.includes(tk.t));
    if (!hits.length) continue;
    const score = hits.reduce((s, tk) => s + tk.w * tk.idf, 0);
    // A class or data attribute alone is weak, unless no other template has it.
    const strong = hits.some((tk) => (tk.kind !== 'class' && tk.kind !== 'data') || (tk.df === 1 && tk.t.length >= 6));
    if (hits.length < 2 && !strong) continue;

    const lines = f.text.split('\n');
    let bestLine = 0;
    let bestScore = -1;
    for (let i = 0; i < lines.length; i++) {
      const s = hits.reduce((acc, tk) => acc + (lines[i].includes(tk.t) ? tk.w * tk.idf : 0), 0);
      if (s > bestScore) { bestScore = s; bestLine = i; }
    }
    candidates.push({ file: f.path, line: bestLine + 1, score, matched: hits.map((h) => h.t).slice(0, 4) });
  }
  return candidates.sort((a, b) => b.score - a.score).slice(0, 2);
}

// Adds `sources` to each issue: [{ file, lines, matched }], best file first.
export function mapSources(index, issues) {
  let mapped = 0;
  for (const issue of issues) {
    const found = new Map();
    for (const ex of issue.examples) {
      for (const c of locate(index, ex.html ?? '')) {
        const key = `${c.file}:${c.line}`;
        if (!found.has(key) || found.get(key).score < c.score) found.set(key, c);
      }
    }
    const byFile = new Map();
    for (const c of [...found.values()].sort((a, b) => b.score - a.score)) {
      if (!byFile.has(c.file)) byFile.set(c.file, { file: c.file, score: c.score, lines: [], matched: [] });
      const f = byFile.get(c.file);
      if (f.lines.length) f.score += c.score; // several elements in one file make it likelier
      if (f.lines.length < 4) f.lines.push(c.line);
      for (const m of c.matched) if (f.matched.length < 4 && !f.matched.includes(m)) f.matched.push(m);
    }
    // Keep only files that match nearly as well as the best one.
    const files = [...byFile.values()].sort((a, b) => b.score - a.score);
    const top = files[0]?.score ?? 0;
    issue.sources = files
      .filter((f) => f.score >= top * 0.5)
      .slice(0, 3)
      .map(({ file, lines, matched }) => ({ file, lines: lines.sort((a, b) => a - b), matched }));
    if (issue.sources.length) mapped++;
  }
  return { files: index.files.length, mapped };
}
