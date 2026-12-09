import { execFileSync } from 'node:child_process';
import { CliError } from '../cli-output.ts';

export type Theme = 'light' | 'dark';

export function systemTheme({
  platform = process.platform,
  readAppearance = () =>
    execFileSync('defaults', ['read', '-g', 'AppleInterfaceStyle'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
} = {}): Theme {
  if (platform !== 'darwin') return 'light';
  try {
    return readAppearance().trim() === 'Dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveThemes(option = 'both', readSystemTheme = systemTheme): Theme[] {
  if (option !== 'both' && option !== 'light' && option !== 'dark' && option !== 'system') {
    throw new CliError('USAGE_INVALID', 'Choose --theme=both, light, dark, or system.');
  }
  if (option === 'both') return ['light', 'dark'];
  return [option === 'system' ? readSystemTheme() : option];
}
