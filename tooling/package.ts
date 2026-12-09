import { chmodSync, copyFileSync } from 'node:fs';

for (const [source, target] of [
  ['design/tokens.css', 'public/tokens.css'],
  ['design/art/adg-mark.svg', 'public/favicon.svg'],
  ...['review-embed.css', 'runtime.d.ts', 'inspect.d.ts', 'source-comments.go'].map(file => [
    `src/toolkit/${file}`,
    `dist/toolkit/${file}`,
  ]),
]) {
  copyFileSync(new URL(`../${source}`, import.meta.url), new URL(`../${target}`, import.meta.url));
}
chmodSync(new URL('../dist/cli.js', import.meta.url), 0o755);
