import { AsyncLocalStorage } from 'node:async_hooks';
import { icons } from 'lucide';
import { escape } from './html.ts';
export { escape };
type Props = Record<string, unknown>;
export type Capture = (
  | { region: string; selector?: never; page?: never }
  | { selector: string; region?: never; page?: never }
  | { page: true; region?: never; selector?: never }
) & { viewport?: string; origin?: string; clicks?: string[] };
export type FrameKind = 'screen' | 'specimen' | 'host';
export interface FrameProps {
  name: string;
  kind?: FrameKind;
  width?: number;
  height?: number;
  fixture?: string;
  capture?: Capture;
  parent?: { source: string; frame: string; selector: string };
  note?: string;
  locale?: string;
  proposed?: string;
  expressive?: string;
  group?: string;
  variant?: string;
  title?: string;
  entry?: string;
  stateOf?: string;
  variants?: readonly (Pick<FrameProps, 'name' | 'title' | 'variant' | 'note' | 'links' | 'subjects'> & {
    children: unknown;
  })[];
  samples?: readonly { name: string; title?: string; fixture: string; state: string; capture?: Capture }[];
  subjects?: string;
  links?: Record<string, string | { to: string; title?: string }>;
  children?: unknown;
}
interface ComponentOwner {
  source: string;
  export: string;
}
interface Identity {
  key: string | number;
  owner?: ComponentOwner;
  root?: number;
}
interface Markup {
  html: string;
  toString(): string;
  withOwner?(owner: ComponentOwner): unknown;
  withIdentity?(identity: Identity): unknown;
}
interface SourceLocation {
  fileName: string;
  lineNumber: number;
  columnNumber: number;
}

const voids = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
export const markup = (html: string): Markup => ({
  html,
  toString() {
    return this.html;
  },
});
export function children(value: unknown): string {
  if (value == null || typeof value === 'boolean') return '';
  if (Array.isArray(value)) return value.map(children).join('');
  if (typeof value === 'object' && typeof (value as Partial<Markup>).html === 'string') return (value as Markup).html;
  return escape(value);
}
export function attributes(props: Props) {
  return Object.entries(props)
    .filter(([key, value]) => !['children', 'key', '__source'].includes(key) && value != null && value !== false)
    .map(([key, value]) => {
      if (/^on/i.test(key) || key === 'className' || key === 'dangerouslySetInnerHTML')
        throw Error(`Forbidden attribute ${key}; use static markup and class`);
      if (key === 'style' && typeof value === 'object')
        value = Object.entries(value!)
          .filter(([, v]) => v !== undefined && v !== null && v !== false)
          .map(
            ([name, v]) =>
              `${name.startsWith('--') ? name : name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}:${typeof v === 'number' && !/^(opacity|zIndex|fontWeight|lineHeight|flex|flexGrow|flexShrink|order|gridColumn|gridRow|scale)$/.test(name) && !name.startsWith('--') ? v + 'px' : (v as string)}`,
          )
          .join(';');
      return ` ${key}="${escape(value === true ? '' : value)}"`;
    })
    .join('');
}
const designScopes = new AsyncLocalStorage<{ study: boolean; artwork: Map<unknown, string> }>(),
  fallbackArtwork = new Map<unknown, string>();
const artworkSources = () => designScopes.getStore()?.artwork ?? fallbackArtwork;
export const withDesignScope = <Result>(study: boolean, work: () => Result) =>
  designScopes.run({ study, artwork: new Map() }, work);
export function assertStaticElement(type: string, props?: Props) {
  const tag = type.toLowerCase(),
    scope = designScopes.getStore();
  if (tag === 'script' || (tag === 'style' && !scope))
    throw Error(`Forbidden <${type}>; use tokens and utility classes`);
  if (scope?.study || tag === 'style') {
    const event = Object.keys(props ?? {}).find(
      key => /^on/i.test(key) && props![key] != null && props![key] !== false,
    );
    if (event) throw Error(`Forbidden attribute ${event}; use static markup and class`);
  }
  return tag;
}
export function registerArtwork(url: string, source: string) {
  artworkSources().set(url, source);
  return url;
}
export const artworkSource = (url: unknown) => artworkSources().get(url);
const componentOwners = new WeakMap<object, ComponentOwner>();
export const componentOwner = (component: unknown) => componentOwners.get(component as object);
export function registerComponent(component: unknown, source: string, name: string) {
  if (typeof component === 'function' && !componentOwners.has(component))
    componentOwners.set(component, { source, export: name });
}
const stampIdentity = (value: unknown, identity: Identity): unknown =>
  Array.isArray(value)
    ? value.map((item, root) => stampIdentity(item, { ...identity, root }))
    : (value as Markup | null | undefined)?.withIdentity
      ? (value as Markup).withIdentity!(identity)
      : value;
const stamp = (value: unknown, owner: ComponentOwner): unknown =>
  Array.isArray(value)
    ? value.map(item => stamp(item, owner))
    : (value as Markup | null | undefined)?.withOwner
      ? (value as Markup).withOwner!(owner)
      : value;
export const Fragment = ({ children: value }: { children?: unknown }): Markup => ({
  ...markup(children(value)),
  withOwner: owner => Fragment({ children: stamp(value, owner) }),
  withIdentity: identity => Fragment({ children: stampIdentity(Array.isArray(value) ? value : [value], identity) }),
});
export function jsx(type: string, props?: Props, key?: unknown): Markup;
export function jsx(type: unknown, props?: Props, key?: unknown): unknown;
export function jsx(type: unknown, props: Props = {}, key = props.key): unknown {
  if (
    key !== undefined &&
    key !== null &&
    !((typeof key === 'string' && key.length) || (typeof key === 'number' && Number.isFinite(key)))
  )
    throw Error('JSX key must be a nonempty string or finite number');
  props = { ...props, key: undefined };
  if (typeof type === 'function') {
    const value = type(props),
      owner = componentOwners.get(type);
    const owned = owner ? stamp(value, owner) : value;
    return key == null ? owned : stampIdentity(owned, { key, ...(owner ? { owner } : {}) });
  }
  const tag = type as string;
  const styleTag = assertStaticElement(tag, props) === 'style';
  if (styleTag && props.children != null && typeof props.children !== 'string')
    throw Error('Use a CSS string inside <style>');
  const art = artworkSource(props.src ?? props.href ?? props['xlink:href']);
  if (art) props = { ...props, 'data-adg-art': art };
  if (key != null)
    props = {
      ...props,
      'data-adg-keys': JSON.stringify([
        ...(props['data-adg-keys'] ? JSON.parse(props['data-adg-keys'] as string) : []),
        { key },
      ]),
    };
  let html = `<${tag}${attributes(props)}>`;
  if (!voids.has(tag)) {
    const content = styleTag
      ? ((props.children ?? '') as string).replace(/<\/style/gi, (tag: string) => '\\3c ' + tag.slice(1))
      : children(props.children);
    html += `${content}</${tag}>`;
  }
  const result = markup(html);
  result.withOwner = owner =>
    jsx(tag, {
      ...props,
      'data-adg-owners': JSON.stringify([
        ...(props['data-adg-owners'] ? JSON.parse(props['data-adg-owners'] as string) : []),
        owner,
      ]),
    });
  result.withIdentity = identity =>
    jsx(tag, {
      ...props,
      key: undefined,
      'data-adg-keys': JSON.stringify([
        ...(props['data-adg-keys'] ? JSON.parse(props['data-adg-keys'] as string) : []),
        identity,
      ]),
    });
  return result;
}
export const jsxs = jsx;
let frameOrigins: WeakMap<object, SourceLocation> | undefined;
export const captureFrameOrigins = () => (frameOrigins ??= new WeakMap());
export function recordFrameOrigin(value: object, source?: SourceLocation | null) {
  if (frameOrigins && source) frameOrigins.set(value, source);
}
export function transferFrameOrigin(from: object, to: object) {
  if (frameOrigins?.has(from)) frameOrigins.set(to, frameOrigins.get(from)!);
}
export function jsxDEV(type: unknown, props?: Props, key?: unknown, _isStatic?: boolean, source?: SourceLocation) {
  try {
    const value = jsx(type, props, key);
    if (frameOrigins && type === Frame && source)
      for (const frame of Array.isArray(value) ? value : [value]) frameOrigins.set(frame as object, source);
    return value;
  } catch (caught) {
    const error = caught as Error & { located?: boolean };
    if (!error.located && source) {
      error.message = `${source.fileName}:${source.lineNumber}:${source.columnNumber}: ${error.message}`;
      error.located = true;
    }
    throw error;
  }
}
// Render one state at a time. Inactive examples must never affect layout, ids or resources.
export function frameCases(props: FrameInput): (FrameProps & { localVariant?: boolean })[] {
  const { variants, ...primary } = props;
  if (variants === undefined) {
    if (!props.name) throw Error('Expected a named Frame or a nonempty variant set');
    return [props];
  }
  if (!primary.name && ('fixture' in props || 'capture' in props || primary.children != null))
    throw Error('Name the primary Frame explicitly when binding a capture or children');
  if (!Array.isArray(variants) || !variants.length || primary.stateOf || primary.samples || primary.parent)
    throw Error('Declare variants on a primary Frame without samples or parent');
  const name = primary.name ?? variants[0]?.name;
  const { group, width, height, locale, entry, expressive, proposed, kind } = primary;
  const cases = variants.map(item => {
    if (
      !item ||
      item.children == null ||
      Object.keys(item).some(
        key => !['name', 'children', 'title', 'variant', 'note', 'links', 'subjects'].includes(key),
      )
    )
      throw Error('Expected a named variant with children. Use an independent Frame for a different host or capture.');
    if (item.name === name && primary.children == null) return { ...primary, ...item };
    return {
      group,
      width,
      height,
      locale,
      entry,
      expressive,
      proposed,
      kind,
      ...item,
      stateOf: name,
      localVariant: true,
    };
  });
  if (primary.children != null) return [{ ...primary, name }, ...cases];
  if (variants[0]?.name !== name) throw Error('The first variant must match the Frame name when children are omitted');
  return cases;
}
export type FrameInput = Omit<FrameProps, 'name'> &
  ({ name: string } | { name?: never; variants: NonNullable<FrameProps['variants']> });
export function Frame(props: FrameInput) {
  const cases = frameCases(props).map(({ children: content, ...meta }) => ({
    frame: true,
    ...meta,
    html: children(content),
  }));
  return cases.length === 1 ? cases[0] : cases;
}
export function Icon({
  name,
  size = 16,
  class: className,
  ...props
}: Props & { name: string; size?: number; class?: string }) {
  const key = name
    .split('-')
    .map(s => s[0].toUpperCase() + s.slice(1))
    .join('');
  const geometry = icons[key as keyof typeof icons];
  if (!geometry) throw Error(`Unknown Lucide icon ${name}`);
  return jsx('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': (1.75 * 24) / size,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    class: className,
    ...props,
    'data-adg-icon': name,
    children: geometry.map(([tag, attrs]) => jsx(tag, attrs)),
  });
}
export function artwork(source: string, props: Props, provenance?: string): Markup {
  if (provenance) props = { ...props, 'data-adg-art': provenance };
  const match = source.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/i);
  if (!match) throw Error('Invalid SVG artwork');
  let attrs = match[1];
  for (const key of Object.keys(props)) attrs = attrs.replace(new RegExp(`\\s${key}\\s*=\\s*(["']).*?\\1`, 'g'), '');
  const result = markup(`<svg${attrs}${attributes(props)}>${match[2]}</svg>`);
  result.withIdentity = identity =>
    artwork(
      source,
      {
        ...props,
        'data-adg-keys': JSON.stringify([
          ...(props['data-adg-keys'] ? JSON.parse(props['data-adg-keys'] as string) : []),
          identity,
        ]),
      },
      provenance,
    );
  result.withOwner = owner =>
    artwork(source, {
      ...props,
      'data-adg-owners': JSON.stringify([
        ...(props['data-adg-owners'] ? JSON.parse(props['data-adg-owners'] as string) : []),
        owner,
      ]),
    });
  return result;
}
