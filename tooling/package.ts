import { chmodSync, copyFileSync } from 'node:fs';
import { designAssets } from '../src/ui-assets.ts';

for (const [source, target] of [
  ...Object.entries(designAssets).map(([file, source]) => ['design/' + source, 'public/' + file]),
  ...['review-embed.css', 'runtime.d.ts', 'inspect.d.ts', 'source-comments.go'].map(file => [
    `src/toolkit/${file}`,
    `dist/toolkit/${file}`,
  ]),
]) {
  copyFileSync(new URL(`../${source}`, import.meta.url), new URL(`../${target}`, import.meta.url));
}
chmodSync(new URL('../dist/cli.js', import.meta.url), 0o755);
