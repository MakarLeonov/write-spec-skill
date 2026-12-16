import { resolve } from 'node:path';
import { indexSpec, loadSpec, plain } from './spec.mjs';

function validate({ Marked, meta, markdown, problem }) {
  const parser = new Marked({ gfm: true });
  const tokens = parser.lexer(markdown);
  const { entries, definitions, checks, slugs } = indexSpec(tokens);
  const errors = new Set();
  const warnings = new Set();
  const seen = new Set();

  if (problem) errors.add(problem);
  else {
    for (const key of ['created', 'updated', 'version', 'status']) {
      if (!meta.get(key)?.trim()) warnings.add(`Нет поля ${key}. Проверьте источник перед заполнением.`);
    }
    for (const key of ['created', 'updated']) {
      const value = meta.get(key);
      if (!value) continue;
      const date = new Date(value + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(date) || !date.toISOString().startsWith(value)) {
        errors.add(`${key} — нужна календарная дата YYYY-MM-DD.`);
      }
    }
    if (meta.get('created') > meta.get('updated')) errors.add('updated раньше created.');
    if (meta.has('task_url')) {
      const url = meta.get('task_url');
      if (!/^https?:\/\/[^\s/]+/i.test(url) || /\s/.test(url) || !URL.canParse(url)) {
        errors.add('task_url — нужна полная ссылка HTTP или HTTPS.');
      }
    }
  }

  if (tokens.filter(t => t.type === 'heading' && t.depth === 1).length !== 1) {
    warnings.add('Проверьте заголовок документа. Ожидается один H1.');
  }
  if (!entries.some(e => !e.id.startsWith('AC-'))) errors.add('Нет определений FR, BR или NFR.');
  for (const { id, targets, rest, body, missingResult } of entries) {
    if (seen.has(id)) errors.add(`${id} — повторное определение.`);
    seen.add(id);
    if (!/[\p{L}\p{N}]/u.test(body)) errors.add(`${id} — пустой текст.`);
    if (id.startsWith('AC-')) {
      if (missingResult) errors.add(`${id} — пустая ячейка результата.`);
      if (!targets.length) errors.add(`${id} — укажите связь в виде «${id} → FR-01».`);
      else if (/^[,;→]|^->|^(?:N?FR|BR|AC)-\d+/.test(rest)) {
        errors.add(`${id} — проверьте перечень требований после стрелки. Разделитель — запятая.`);
      }
      for (const target of targets) {
        if (!definitions.has(target)) errors.add(`${id} → ${target} — требование не найдено.`);
      }
    } else {
      if (!checks.has(id)) errors.add(`${id} — нет связанного AC.`);
      const vague = /(?:^|[^\p{L}])(быстро|своевременно|при необходимости|недавно|и так далее)(?!\p{L})/iu.exec(body);
      if (vague) warnings.add(`${id} — уточните, однозначно ли «${vague[1]}».`);
    }
  }

  parser.walkTokens(tokens, t => {
    if (t.type === 'link' && t.href.startsWith('#')) {
      let anchor;
      try { anchor = decodeURIComponent(t.href.slice(1)); } catch { /* invalid fragment */ }
      if (!definitions.has(anchor) && !slugs.has(anchor)) errors.add(`${t.href} — нет такой цели в HTML.`);
    }
    if (t.type === 'blockquote' && /^блокер[.:!\s]/iu.test(plain(t.tokens))
        && /^(согласовано|согласована|утверждено|утверждена|принято|approved|accepted)$/iu.test(meta.get('status')?.trim())) {
      errors.add('Статус согласования несовместим с пометкой «Блокер».');
    }
    if (t.type === 'text' && !t.tokens && /\b(?:TODO|TBD|FIXME)\b/i.test(t.text)) {
      warnings.add('Остались TODO, TBD или FIXME. Проверьте открытые вопросы.');
    }
  });
  return { errors, warnings };
}

const [file, entry, extra] = process.argv.slice(2);
if (!file || !file.endsWith('.md') || extra) {
  console.error('Usage: node validate-spec.mjs <spec.md> [path-to-marked-entry]');
  process.exitCode = 2;
} else {
  try {
    const { errors, warnings } = validate(await loadSpec(resolve(file), entry));
    for (const message of errors) console.error('Ошибка:', message);
    for (const message of warnings) console.warn('Предупреждение:', message);
    console.log(`Структура Markdown — ошибок ${errors.size}, предупреждений ${warnings.size}.`);
    process.exitCode = errors.size ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
