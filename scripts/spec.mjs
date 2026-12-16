import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function loadSpec(inputPath, markedEntry) {
  const requireFromSkill = createRequire(import.meta.url);
  let parserPath;
  try {
    parserPath = markedEntry ? resolve(markedEntry) : requireFromSkill.resolve('marked', { paths: [dirname(fileURLToPath(import.meta.url)), dirname(inputPath)] });
  } catch {
    throw new Error('Установите marked в скилле или проекте либо укажите путь к модулю.');
  }

  const library = await import(pathToFileURL(parserPath).href);
  const { Marked, Renderer } = library.Marked ? library : library.default;
  const source = (await readFile(inputPath, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return { Marked, Renderer, ...readPassport(source) };
}

// Only consume the skill's flat scalar format. Keep unfamiliar front matter visible.
export function readPassport(source) {
  const block = source.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  const meta = new Map();
  const invalid = problem => ({ markdown: source, meta: new Map(), problem });
  if (!block && /^---\n(?:created|updated|version|status|task|task_url):/.test(source)) {
    return invalid('Не закрыт паспорт.');
  }
  if (block) {
    for (const line of block[1].split('\n')) {
      if (!line.trim()) continue;
      const field = /^(created|updated|version|status|task|task_url):[ \t]+(.+)$/.exec(line);
      if (!field) return invalid('Ожидаются плоские поля паспорта write-spec.');
      if (meta.has(field[1])) return invalid('Повтор поля ' + field[1]);
      const value = field[2].trim();
      let scalar = value;
      if (value.startsWith('"')) {
        try { scalar = JSON.parse(value); } catch { return invalid('Некорректные кавычки в поле ' + field[1]); }
      } else if (value.startsWith("'")) {
        if (!/^'(?:[^']|'')*'$/.test(value)) return invalid('Некорректное поле ' + field[1]);
        scalar = value.slice(1, -1).replaceAll("''", "'");
      }
      meta.set(field[1], scalar);
    }
  }
  return { meta, markdown: source.slice(block?.[0].length ?? 0) };
}

export const plain = tokens => tokens.map(t => t.tokens ? plain(t.tokens) : t.text ?? '').join('');

// Both tools need the same definition sites, acceptance edges and heading anchors.
export function indexSpec(tokens) {
  const sections = [];
  const slugs = new Set();
  const definitions = new Map();
  const checks = new Map();
  const entries = [];

  function indexEntry(tokens, cells = [], missingResult = false) {
    const text = plain(tokens);
    const id = /^(?:N?FR|BR|AC)-\d+\b/.exec(text)?.[0];
    let first = tokens[0];
    while (first?.tokens && first.type !== 'link') first = first.tokens[0];
    if (!id || !['text', 'codespan'].includes(first?.type)) return;
    const refs = /^AC-\d+\s*(?:→|->)\s*((?:N?FR|BR)-\d+(?:\s*,\s*(?:N?FR|BR)-\d+)*)/.exec(text);
    const targets = refs?.[1].split(/\s*,\s*/) ?? [];
    const rest = text.slice(refs?.[0].length ?? id.length).trim();
    const body = [rest, ...cells.map(cell => plain(cell.tokens))].join(' ').trim();
    entries.push({ id, targets, rest, body, missingResult });
    if (definitions.has(id)) return;
    definitions.set(id, tokens);
    for (const ref of targets) {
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
        const resultColumn = token.header.findIndex(cell =>
          /^(?:наблюдаемый |ожидаемый )?(?:результат|исход|expected result|then)$/iu.test(plain(cell.tokens).trim()));
        for (const row of token.rows) {
          const missing = resultColumn > 0 && !plain(row[resultColumn].tokens).trim();
          indexEntry(row[0].tokens, row.slice(1), missing);
        }
      }
    }
  }

  indexBlocks(tokens);
  return { sections, slugs, definitions, checks, entries };
}
