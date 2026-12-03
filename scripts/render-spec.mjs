import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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

const requireFromSource = createRequire(inputPath);
let parserPath;
try {
  parserPath = markedEntry ? resolve(markedEntry) : requireFromSource.resolve('marked');
} catch {
  console.error('Install marked in the project, pass its entry path, or use the project Markdown renderer.');
  process.exit(1);
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const { Marked } = await import(pathToFileURL(parserPath).href);
const parser = new Marked({
  gfm: true,
  renderer: {
    html(token) {
      return escapeHtml(token.text);
    },
  },
});
const markdown = await readFile(inputPath, 'utf8');
const tokens = parser.lexer(markdown);
const heading = tokens.find(token => token.type === 'heading' && token.depth === 1);
const title = escapeHtml(heading?.text ?? 'Спецификация');
const lang = /[А-Яа-яЁё]/u.test(markdown) ? 'ru' : 'en';
const body = parser.parser(tokens);

await writeFile(outputPath, `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>
  :root { color-scheme: light; font: 16px/1.6 system-ui, sans-serif; color: #1c2632; background: #f1f4f7; }
  * { box-sizing: border-box; }
  body { margin: 0; }
  main { max-width: 920px; margin: 2rem auto; padding: clamp(1.1rem, 4vw, 3rem); background: white; border: 1px solid #dbe2e8; border-radius: 12px; overflow-wrap: anywhere; }
  h1, h2, h3 { line-height: 1.22; }
  h1 { font-size: clamp(1.8rem, 5vw, 2.55rem); margin: 0 0 1.3rem; }
  h2 { font-size: 1.4rem; margin: 2rem 0 .65rem; padding-top: 1rem; border-top: 1px solid #dbe2e8; }
  h3 { font-size: 1.08rem; margin: 1.3rem 0 .35rem; }
  p, ul, ol { margin: .55rem 0 .9rem; }
  ul, ol { padding-left: 1.45rem; }
  li + li { margin-top: .35rem; }
  a { color: #144d9b; text-underline-offset: .14em; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 1rem 0; font-size: .95rem; }
  th, td { border: 1px solid #dbe2e8; padding: .55rem .65rem; text-align: left; vertical-align: top; }
  th { background: #eaf0f7; }
  code { background: #eef2f7; border-radius: .2em; padding: .08em .2em; font-size: .92em; }
  pre { overflow: auto; padding: .8rem; background: #eef2f7; border-radius: 6px; }
  img { max-width: 100%; height: auto; }
  @media (max-width: 560px) {
    main { margin: 0; border: 0; border-radius: 0; }
    th, td { padding: .38rem; }
    table { font-size: .86rem; }
  }
  @media print {
    :root { background: white; }
    main { max-width: none; margin: 0; padding: 0; border: 0; }
    h2, h3 { break-after: avoid; }
    tr { break-inside: avoid; }
  }
</style>
</head>
<body><main>${body}</main></body>
</html>
`, 'utf8');
