import { existsSync } from 'node:fs';

export const designAssets = {
  'tokens.css': 'tokens.css',
  'favicon.svg': 'art/adg-mark.svg',
} as const;

// Source checkouts can load reviews before the first build. Published packages carry only public/.
export function uiAsset(file: string) {
  if (Object.hasOwn(designAssets, file)) {
    const source = new URL('../design/' + designAssets[file as keyof typeof designAssets], import.meta.url);
    if (existsSync(source)) return source;
  }
  return new URL('../public/' + file, import.meta.url);
}
