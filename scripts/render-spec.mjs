import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { loadSpec, indexSpec, plain } from './spec.mjs';
import { dirname, extname, resolve } from 'node:path';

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

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const { Marked, Renderer, meta, markdown } = await loadSpec(inputPath, markedEntry);
const ru = /[А-Яа-яЁё]/u.test(markdown);
const label = (r, e) => ru ? r : e;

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
    const codeId = t.type === 'codespan' && (/^(?:AC|N?FR|BR)-\d+$/.test(t.text) ||
      (entry.tokens[0] === t && /^AC-\d+\s*(?:→|->)/.test(t.text)));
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
      const cards = token.rows.length > 0 && token.rows.every(row => definitionCells.has(row[0].tokens))
        && token.header.every(cell => plain(cell.tokens).trim());
      if (cards) {
        for (const row of token.rows) {
          row.forEach((cell, index) => { cell.label = plain(token.header[index].tokens); });
        }
      }
      return `<div class="table-wrap${cards ? ' records' : ''}" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`;
    },
    tablecell(cell) {
      const html = Renderer.prototype.tablecell.call(this, cell);
      return cell.label ? html.replace(/^<td/, () => `<td data-label="${escapeHtml(cell.label)}"`) : html;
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
const { sections, definitions, checks } = indexSpec(tokens);
const definitionCells = new Set(definitions.values());
for (const [id, inline] of definitions) {
  const rendered = linkIds(inline, { tokens: inline });
  if (checks.has(id)) {
    rendered.push({ type: 'specMarkup', html: `<span class="checks">${label('Приёмка', 'Verified by')} ${[...checks.get(id)].map(ac => badge(ac)).join(' ')}</span>` });
  }
  inline.splice(0, inline.length, ...rendered);
}
const body = parser.parser(tokens);
const contents = label('Содержание', 'Contents');
const nav = sections.length > 1 ? `<nav aria-label="${contents}"><details open>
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
