import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [inputArgument, outputArgument, markedEntry] = process.argv.slice(2);
if (!inputArgument || !outputArgument || extname(inputArgument) !== '.md' || extname(outputArgument) !== '.html') {
  console.error('Usage: node render-spec.mjs <spec.md> <preview.html> [path-to-marked-entry]');
  process.exit(2);
}

const inputPath = resolve(inputArgument);
const outputPath = resolve(outputArgument);
if (dirname(inputPath) !== dirname(outputPath)) {
  console.error('Put the preview next to the Markdown source so relative links keep working.');
  process.exit(2);
}

const requireFromSkill = createRequire(import.meta.url);
let parserPath;
try {
  parserPath = markedEntry ? resolve(markedEntry) : requireFromSkill.resolve('marked', { paths: [dirname(fileURLToPath(import.meta.url)), dirname(inputPath)] });
} catch {
  console.error('Install marked in the skill or project, pass its entry path, or use the project Markdown renderer.');
  process.exit(1);
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const library = await import(pathToFileURL(parserPath).href);
const { Marked, Renderer } = library.Marked ? library : library.default;
const source = (await readFile(inputPath, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const { meta, markdown } = readPassport(source);
const ru = /[А-Яа-яЁё]/u.test(markdown);
const label = (r, e) => ru ? r : e;

// Only consume the skill's flat scalar format. Keep unfamiliar front matter visible.
function readPassport(source) {
  const block = source.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  const meta = new Map();
  if (block) {
    for (const line of block[1].split('\n')) {
      if (!line.trim()) continue;
      const field = /^(created|updated|version|status|task|task_url):[ \t]+(.+)$/.exec(line);
      if (!field || meta.has(field[1])) return { markdown: source, meta: new Map() };
      const value = field[2].trim();
      let scalar = value;
      if (value.startsWith('"')) {
        try { scalar = JSON.parse(value); } catch { return { markdown: source, meta: new Map() }; }
      } else if (/^'.*'$/.test(value)) scalar = value.slice(1, -1).replaceAll("''", "'");
      meta.set(field[1], scalar);
    }
  }
  return { meta, markdown: source.slice(block?.[0].length ?? 0) };
}

function passport() {
  const fields = [];
  const url = meta.get('task_url');
  const task = meta.get('task') || url;
  if (task) {
    const text = escapeHtml(task);
    fields.push(/^https?:\/\//i.test(url ?? '') ? `<a href="${escapeHtml(url)}">${text}</a>` : text);
  }
  if (meta.get('status')) fields.push(`<b>${escapeHtml(meta.get('status'))}</b>`);
  if (meta.get('version')) fields.push(`v${escapeHtml(meta.get('version').replace(/^v(?=\d)/, ''))}`);
  for (const [key, name] of [['created', label('Создана', 'Created')], ['updated', label('Обновлена', 'Updated')]]) {
    const value = meta.get(key);
    if (!value) continue;
    const date = new Date(value + 'T00:00:00Z');
    const valid = /^\d{4}-\d\d-\d\d$/.test(value) && !isNaN(date) && date.toISOString().startsWith(value);
    const formatted = valid ? date.toLocaleDateString(ru ? 'ru' : 'en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }) : value;
    fields.push(name + ' ' + escapeHtml(formatted));
  }
  return fields.length ? `<div class="meta">${fields.map(f => `<span>${f}</span>`).join('')}</div>` : '';
}

const sections = [];
const slugs = new Set();
const definitions = new Map();
const checks = new Map();
const plain = tokens => tokens.map(t => t.tokens ? plain(t.tokens) : t.text ?? '').join('');

function indexEntry(tokens) {
  const text = plain(tokens);
  const id = /^(?:N?FR|BR|AC)-\d+\b/.exec(text)?.[0];
  let first = tokens[0];
  while (first?.tokens && first.type !== 'link') first = first.tokens[0];
  if (!id || definitions.has(id) || !['text', 'codespan'].includes(first?.type)) return;
  definitions.set(id, tokens);
  const refs = /^AC-\d+\s*(?:→|->)\s*((?:N?FR|BR)-\d+(?:\s*,\s*(?:N?FR|BR)-\d+)*)/.exec(text);
  for (const ref of refs?.[1].split(/\s*,\s*/) ?? []) {
    if (!checks.has(ref)) checks.set(ref, new Set());
    checks.get(ref).add(id);
  }
}

function indexBlocks(blocks) {
  for (const token of blocks) {
    if (token.type === 'heading') {
      const text = plain(token.tokens);
      const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}_\s-]/gu, '').replace(/\s+/g, '-') || 'section';
      let slug = base;
      for (let i = 1; slugs.has(slug); i++) slug = base + '-' + i;
      slugs.add(slug);
      token.slug = slug;
      if ([2, 3].includes(token.depth)) sections.push({ slug, text, depth: token.depth });
      indexEntry(token.tokens);
    } else if (token.type === 'paragraph' || (token.type === 'text' && token.tokens)) {
      indexEntry(token.tokens);
    } else if (token.type === 'list') {
      for (const item of token.items) indexBlocks(item.tokens);
    } else if (token.type === 'table') {
      for (const row of token.rows) indexEntry(row[0].tokens);
    }
  }
}

function copyButton(id) {
  const title = label('Копировать ссылку', 'Copy link');
  return `<button type="button" data-copy="${id}" aria-label="${title} · ${id}" title="${title}">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M10 13a5 5 0 0 0 7 .5l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-4 4a5 5 0 0 0 7 7l2-2"/></svg></button>`;
}

function badge(id, definition = false) {
  const kind = id.split('-')[0];
  return `<a class="badge ${kind}" ${definition ? `id="${id}"` : ''} href="#${id}">${id}</a>` +
    (definition ? copyButton(id) : '');
}

// Edit only inline text tokens. Never rewrite HTML strings, code examples or link destinations.
function linkIds(tokens, entry) {
  return tokens.flatMap(t => {
    if (['code', 'link', 'image', 'html'].includes(t.type)) return t;
    if (t.tokens) return { ...t, tokens: linkIds(t.tokens, entry) };
    const codeId = t.type === 'codespan' && /^(?:AC|N?FR|BR)-\d+$/.test(t.text);
    if (!codeId && (t.type !== 'text' || t.tokens)) return t;
    const parts = t.text.split(/(\b(?:N?FR|BR|AC)-\d+\b)/g);
    return parts.flatMap((part, i) => {
      if (!part) return [];
      if (i % 2 === 0 || !definitions.has(part)) return { ...t, text: part, raw: part };
      const first = !entry.used && definitions.get(part) === entry.tokens;
      if (first) entry.used = true;
      return { type: 'specMarkup', html: badge(part, first) };
    });
  });
}

const parser = new Marked({
  gfm: true,
  extensions: [{ name: 'specMarkup', renderer: token => token.html }],
  renderer: {
    html(token) { return escapeHtml(token.text); },
    heading(token) {
      const { depth, slug, tokens } = token;
      if (!slug) return Renderer.prototype.heading.call(this, token);
      const summary = /^(кратко|резюме|tl;?dr|summary)$/i.test(plain(tokens));
      return `<h${depth} id="${slug}"${summary ? ' class="summary"' : ''}>${this.parser.parseInline(tokens)}${copyButton(slug)}</h${depth}>\n`;
    },
    table(token) {
      return `<div class="table-wrap" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`;
    },
    blockquote(token) {
      const warning = /^(важно|внимание|блокер|warning|important)[.:!\s]/i.test(plain(token.tokens));
      return `<blockquote${warning ? ' class="warning"' : ''}>${this.parser.parse(token.tokens)}</blockquote>`;
    },
  },
});

const tokens = parser.lexer(markdown);
const heading = tokens.find(t => t.type === 'heading' && t.depth === 1);
const title = escapeHtml(heading ? plain(heading.tokens) : label('Спецификация', 'Specification'));
indexBlocks(tokens);
for (const [id, inline] of definitions) {
  const rendered = linkIds(inline, { tokens: inline });
  if (checks.has(id)) {
    rendered.push({ type: 'specMarkup', html: `<span class="checks">${label('Приёмка', 'Verified by')} ${[...checks.get(id)].map(ac => badge(ac)).join(' ')}</span>` });
  }
  inline.splice(0, inline.length, ...rendered);
}
const body = parser.parser(tokens);
const contents = label('Содержание', 'Contents');
const nav = sections.length ? `<nav aria-label="${contents}"><details open>
  <summary>${contents}</summary><div class="links">${sections.map(s =>
    `<a class="level-${s.depth}" href="#${s.slug}">${escapeHtml(s.text)}</a>`
  ).join('')}</div></details></nav>` : '';

const asset = name => readFile(new URL(name, import.meta.url), 'utf8');
const [css, script] = await Promise.all([asset('preview.css'), asset('navigation.js')]);
const hash = createHash('sha256').update(script).digest('base64');
await writeFile(outputPath, `<!doctype html>
<html lang="${ru ? 'ru' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="script-src 'sha256-${hash}'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
${nav}
<main>${passport()}${body}</main>
<div role="status"></div>
<script>${script}</script>
</body>
</html>
`, 'utf8');
