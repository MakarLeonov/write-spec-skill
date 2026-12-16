import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const example = name => readFileSync(join(root, 'examples', name + '.md'), 'utf8');
const base = example('short');
function run(tool, ...args) {
  return spawnSync(process.execPath, [join(root, 'scripts', tool + '.mjs'), ...args], { encoding: 'utf8' });
}

function fixture(t, text) {
  const dir = mkdtempSync(join(tmpdir(), 'write-spec-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const md = join(dir, 'spec.md');
  const html = join(dir, 'spec.html');
  writeFileSync(md, text);
  const check = run('validate-spec', md);
  assert.equal(readFileSync(md, 'utf8'), text);
  return { check, render() {
    const result = run('render-spec', md, html);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(md, 'utf8'), text);
    return readFileSync(html, 'utf8');
  } };
}

for (const [name, rule, ac] of [['short', 'FR-01', 'AC-01'], ['standard', 'BR-01', 'AC-03'], ['complex', 'NFR-01', 'AC-08']]) {
  test(name + ' validates and links in both directions', t => {
    const { check, render } = fixture(t, example(name));
    assert.equal(check.status, 0, check.stderr);
    assert.equal(check.stderr, '');
    const html = render();
    const anchors = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(anchors).size, anchors.length);
    for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(anchors.includes(target), target);
    assert.ok(html.split('id="' + rule + '"')[1].split('</span>')[0].includes('href="#' + ac + '"'));
    assert.ok(html.split('id="' + ac + '"')[1].split(/<\/(?:li|td)>/)[0].includes('href="#' + rule + '"'));
  });
}

for (const [name, input, message] of [
  ['orphan', base + '- BR-02. Лимит.\n', /BR-02.*AC/],
  ['duplicate rule', base + '- FR-01. Дубль.\n', /FR-01.*повтор/],
  ['duplicate AC', base + '- AC-01 → FR-01. Дубль.\n', /AC-01.*повтор/],
  ['dangling edge', base.replace('→ FR-01', '→ FR-01, BR-40'), /AC-01.*BR-40/],
  ['missing edge', base.replace('→ FR-01', ''), /AC-01.*связь/],
  ['bad delimiter', base.replace('→ FR-01', '→ FR-01; BR-01'), /AC-01.*перечень/],
  ['empty assertion', base + '- AC-02 → FR-01.\n', /AC-02.*пустой/],
  ['missing definitions', '# Только название', /определений/],
  ['invalid leap day', base.replace('2026-12-16', '2026-02-29'), /created/],
  ['reversed dates', base.replace('2026-12-16', '2026-12-17'), /updated/],
  ['bad task URL', base.replace('created:', 'task_url: "https://bad address"\ncreated:'), /task_url/],
  ['duplicate field', base.replace('created:', 'version: "1"\ncreated:'), /Повтор поля version/],
  ['broken link', base + '\n[см.](#missing)', /#missing/],
  ['approval conflict', example('complex').replace('Черновик', 'Согласовано'), /Блокер/],
]) {
  test('rejects ' + name, t => {
    const { check } = fixture(t, input);
    assert.equal(check.status, 1, check.stderr);
    assert.match(check.stderr, message);
  });
}

test('code and quoted examples do not add rules or edges', t => {
  const { check, render } = fixture(t, base + '\n> FR-02. Цитата\n\n```\nFR-01. Дубль\nAC-02 → FR-99\n```\n<script>alert(1)</script>\n');
  assert.equal(check.status, 0, check.stderr);
  const html = render();
  assert.doesNotMatch(html, /id="FR-02"|id="AC-02"|<script>alert/);
});

test('legacy input, duplicate headings, relative paths and TODO', t => {
  const body = '# Spec\r\n## Test\r\n- `BR-01` Rule\r\n## Test\r\n- AC-01 -> BR-01. Check\r\n\r\n[section](#test-1) [other](./other.md) TODO';
  const { check, render } = fixture(t, body);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stderr, /created/);
  assert.match(check.stderr, /TODO/);
  assert.match(render(), /href="\.\/other.md"/);
});

test('CLI distinguishes operational errors from findings', () => {
  assert.equal(run('validate-spec').status, 2);
  assert.equal(run('validate-spec', join(root, 'examples', 'missing.md')).status, 2);
});

test('missing result and dangling reference inside a table', t => {
  const text = example('standard').replace('Приглашения получают A и B', '').replace('AC-02 → BR-01', 'AC-02 → BR-99');
  const { check } = fixture(t, text);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /AC-01.*результат/);
  assert.match(check.stderr, /AC-02.*BR-99/);
});

test('vague words require review, not automatic rejection', t => {
  const { check } = fixture(t, base + '\n- NFR-02. Ответить быстро.\n- AC-03 → NFR-02. Приходит ответ.');
  assert.equal(check.status, 0);
  assert.match(check.stderr, /NFR-02.*быстро/);
});

test('a short spec needs no one-item navigation and keeps code-formatted links', t => {
  const { check, render } = fixture(t, base.replace('**AC-01 → FR-01.**', '`AC-01 → FR-01`'));
  assert.equal(check.status, 0);
  const html = render();
  assert.doesNotMatch(html, /<nav /);
  assert.match(html, /id="AC-01"/);
  assert.match(html, /href="#AC-01"/);
});

test('mobile records preserve escaped headers and ordinary tables stay tables', t => {
  const text = example('standard').replace('Результат |', 'Поле "итог" |') +
    '\n| Группа | Название |\n| --- | --- |\n| A | B |\n';
  const html = fixture(t, text).render();
  assert.ok(html.includes('data-label="Поле &quot;итог&quot;"'));
  assert.equal(html.match(/class="table-wrap records"/g).length, 1);
  assert.equal(html.match(/class="table-wrap"/g).length, 1);
});
