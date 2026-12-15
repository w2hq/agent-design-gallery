import { CliError } from '../cli-output.ts';
import type { CompareFixture, CompareOptions, ProjectConfig } from './config.ts';

export function validateCompareFixture(adapter: Pick<CompareOptions, 'start'>, fixture: CompareFixture) {
  if (
    !fixture ||
    typeof fixture !== 'object' ||
    Array.isArray(fixture) ||
    typeof fixture.url !== 'string' ||
    !['light', 'dark'].includes(fixture.theme) ||
    typeof fixture.locale !== 'string' ||
    !fixture.locale ||
    !Number.isFinite(Date.parse(fixture.clock))
  ) {
    throw new CliError(
      'CONFIG_INVALID',
      'compare.fixture must return url, theme (light/dark), locale and a valid clock; fix adg.config.mjs',
    );
  }
  if (fixture.timezone !== undefined) {
    try {
      if (typeof fixture.timezone !== 'string' || !fixture.timezone || /^[+-]/.test(fixture.timezone))
        throw new Error();
      new Intl.DateTimeFormat('en-US', { timeZone: fixture.timezone });
    } catch {
      throw new CliError(
        'CONFIG_INVALID',
        'compare.fixture timezone must be a valid IANA time zone such as Asia/Shanghai; fix adg.config.mjs',
      );
    }
  }
  if (!adapter.start && !/^https?:\/\//i.test(fixture.url)) {
    throw new CliError('CONFIG_INVALID', 'Relative fixture URL needs compare.start; add it or return an absolute URL');
  }
}

export function compareFixtureUrl(
  adapter: CompareOptions,
  fixture: CompareFixture,
  binding: { port?: number; origin?: string; requireBound?: boolean } = {},
) {
  validateCompareFixture(adapter, fixture);
  const relativeUrl = !/^https?:\/\//i.test(fixture.url);
  const port = binding.port ?? adapter.port;
  const base =
    binding.origin ??
    (port > 0 ? `http://127.0.0.1:${port}` : !binding.requireBound && adapter.start ? 'http://127.0.0.1:1' : null);
  if (relativeUrl && !base) {
    throw new CliError(
      'CONFIG_INVALID',
      'compare.port 0 needs compare.start to return { stop, port } or { stop, url }; fix adg.config.mjs',
    );
  }
  try {
    const url = base ? new URL(fixture.url, base) : new URL(fixture.url);
    if (['http:', 'https:'].includes(url.protocol)) return url.href;
  } catch (cause) {
    throw new CliError('CONFIG_INVALID', 'Fixture URL must be a valid HTTP or HTTPS URL; fix compare.fixture', {
      cause,
    });
  }
  throw new CliError('CONFIG_INVALID', 'Fixture URL must use HTTP or HTTPS; fix compare.fixture');
}

export function resolveFixture(
  config: ProjectConfig,
  fixture: Awaited<ReturnType<NonNullable<CompareOptions['fixture']>>>,
) {
  if (fixture && typeof fixture === 'object' && 'scene' in fixture) {
    const scene = config.sceneProvider?.scenes.find(item => item.id === fixture.scene);
    if (!scene || !['light', 'dark'].includes(fixture.theme) || 'url' in fixture)
      throw new CliError('CONFIG_INVALID', 'Use an existing scene and light or dark theme for compare.fixture.');
    return { scene, theme: fixture.theme, locale: 'en-US', timezone: 'UTC' };
  }
  compareFixtureUrl(config.compare, fixture);
  return fixture;
}
