import { CliError } from './cli-output.ts';
import { readViewRoute, viewURL, viewerBase } from '../public/view-route.js';
import { sceneFromSource } from './toolkit/scene-provider.ts';
import { legacyFrameMappings, legacyFrameMatch } from './comments-scenes.ts';

import type { ProjectConfig } from './toolkit/config.ts';

interface PreviewOptions {
  asset?: string;
  frame?: string;
  group?: string;
  layer?: string;
  tokens?: boolean;
  base?: string;
  comment?: string;
  mode?: string;
}

export function resolveLegacyFrame(config: Pick<ProjectConfig, 'sceneProvider'>, source: string, frame: string) {
  const match = legacyFrameMatch(legacyFrameMappings(config), source, frame);
  if (match.state === 'ambiguous')
    throw new CliError('MIGRATION_CONFLICT', 'The old source and frame map to multiple scenes.');
  return match.scenes[0] ?? null;
}

export function previewTarget(options: PreviewOptions): PreviewOptions {
  const { asset, frame, group, layer, tokens, base, comment, mode = 'query' } = options;
  if (!['path', 'query'].includes(mode)) throw new CliError('USAGE_INVALID', 'Choose --mode=path or --mode=query.');
  if (comment !== undefined) {
    if (
      !/^#?[1-9]\d*$/.test(comment) ||
      !Number.isSafeInteger(Number(comment.replace(/^#/, ''))) ||
      [asset, frame, group, layer, tokens, base, options.mode].some(value => value !== undefined)
    )
      throw new CliError('USAGE_INVALID', 'Use --comment=<number> by itself.');
    return { comment: comment.replace(/^#/, '') };
  }
  const targets = [asset, group, layer, tokens].filter(value => value !== undefined && value !== false);
  if (targets.length > 1 || (frame !== undefined && !asset) || targets.some(value => value === '') || frame === '')
    throw new CliError('USAGE_INVALID', 'Choose one of --asset, --group, --layer, or --tokens. --frame needs --asset.');
  if (
    asset &&
    (!(/\.(tsx|svg|mmd)$/i.test(asset) || sceneFromSource(asset)) ||
      asset.includes('\\') ||
      asset.split('/').some((part: string) => !part || part === '.' || part === '..'))
  )
    throw new CliError(
      'USAGE_INVALID',
      'Use a design-relative .tsx/.svg path, a project-relative .mmd path, or scenes/<id>.scene for --asset.',
    );
  if (tokens && mode === 'path') throw new CliError('USAGE_INVALID', 'Use --mode=query for --tokens.');
  if (base !== undefined && !base.trim())
    throw new CliError('USAGE_INVALID', 'Set --base to a Git revision, for example HEAD.');
  return { asset, frame, group, layer, tokens, mode, ...(base !== undefined ? { base } : {}) };
}

export function previewURL(input: string | URL, target: PreviewOptions) {
  let base;
  try {
    base = new URL(input);
  } catch {
    throw new CliError('USAGE_INVALID', 'Enter an absolute ADG viewer URL.');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
    throw new CliError('USAGE_INVALID', 'Enter an HTTP or HTTPS viewer URL without credentials.');
  const pathname = base.pathname.replace(/^(\/(?:p|i)\/[A-Za-z0-9_-]+)$/, '$1/');
  const root = viewerBase(pathname);
  if (pathname !== root && !pathname.startsWith(`${root}view/`) && pathname !== `${root}index.html`)
    throw new CliError('USAGE_INVALID', 'Use a direct viewer, hub project, or live instance URL.');
  if (target.comment) {
    base.pathname = root;
    base.search = base.hash = '';
    base.searchParams.set('comment', target.comment);
    return base;
  }
  const previous = target.asset || target.group || target.layer || target.tokens ? null : readViewRoute(base);
  const [kind, ...name] = (previous?.scope ?? '').split(':');
  const key = name.join(':');
  const asset = target.asset ?? previous?.target?.path ?? (kind === 'asset' ? key : null);
  const group = asset ? null : (target.group ?? previous?.target?.group ?? (kind === 'group' ? key : null));
  const layer = target.layer ?? (kind === 'layer' ? key : null);
  const frame = target.frame ?? previous?.target?.form;
  const element = frame ? previous?.target?.element : null;
  const tokens = target.tokens || kind === 'tokens';
  const { mode } = target;
  base.pathname = root;
  const revision = target.base ?? base.searchParams.get('base');
  base.search = base.hash = '';
  if (revision !== null && revision !== undefined) base.searchParams.set('base', revision);
  if (tokens && mode === 'path') throw new CliError('USAGE_INVALID', 'Use --mode=query for --tokens.');
  if (tokens) return viewURL(base, 'tokens');
  if (mode === 'query') {
    if (asset) base.searchParams.set('asset', asset);
    if (group) base.searchParams.set('group', group);
    if (!asset && !group && layer) base.searchParams.set('scope', `layer:${layer}`);
    if (!asset && !group && kind === 'all') base.searchParams.set('scope', 'all');
    if (frame) base.searchParams.set('frame', frame);
    if (element) base.searchParams.set('element', element.id);
    return base;
  }
  const parent = asset?.endsWith('.scene')
    ? null
    : (layer ?? (asset?.endsWith('.mmd') ? 'arch' : asset?.includes('/') ? asset.split('/')[0] : null));
  if (!parent && !group && !asset && kind !== 'all') return base;
  return viewURL(base, parent ? `layer:${parent}` : 'all', { path: asset, group, form: frame, element });
}
