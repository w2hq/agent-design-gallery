import { extname } from 'node:path';

export function moduleURL(specifier: string, from: string): URL {
  return new URL(specifier + extname(new URL(from).pathname), from);
}
