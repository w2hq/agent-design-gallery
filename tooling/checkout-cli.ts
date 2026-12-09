import { existsSync } from 'node:fs';
import path from 'node:path';

export function checkoutCLI(directory: string): string {
  const typescript = path.resolve(directory, 'src', 'cli.ts');
  return existsSync(typescript) ? typescript : path.resolve(directory, 'src', 'cli.mjs');
}
