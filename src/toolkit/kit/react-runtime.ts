import { icons } from 'lucide';
import type { AuthoredFrame } from '../build.ts';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import {
  artworkSource,
  frameCases,
  assertStaticElement,
  componentOwner,
  recordFrameOrigin,
  registerArtwork,
  registerComponent,
  transferFrameOrigin,
} from '../runtime.ts';
import { unwrapAdgMarkers } from './html-markers.ts';

type Props = Record<string, unknown>;
type FrameProps = Omit<AuthoredFrame, 'html' | 'frame' | 'kitResources'> & { children?: unknown };
type IconProps = { name: string; size?: number; class?: string };
type ElementFactory = (type: unknown, props?: Props | null, ...args: unknown[]) => object;
type ReactModule = { createElement: ElementFactory; Fragment: unknown };
type JsxFunctions = { jsx?: ElementFactory; jsxs?: ElementFactory; Fragment?: unknown };
type JsxRuntime = JsxFunctions & { default?: JsxFunctions };
type SourceLocation = NonNullable<Parameters<typeof recordFrameOrigin>[1]>;
type JsxDevArgs = [isStatic?: boolean, source?: SourceLocation, self?: unknown];
type StaticRenderer = (value: unknown) => string;
type RendererModule = { renderToStaticMarkup?: StaticRenderer; default?: { renderToStaticMarkup?: StaticRenderer } };
type FrameElement = { type: unknown; props?: FrameProps };

function Frame(props: FrameProps) {
  return props;
}

const SVG_ATTR_MAP: Record<string, string> = {
  class: 'className',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'clip-rule': 'clipRule',
  'clip-path': 'clipPath',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  'xlink:href': 'xlinkHref',
};

function mapSvgAttrName(name: string) {
  if (name.startsWith('data-') || name.startsWith('aria-')) return name;
  if (Object.hasOwn(SVG_ATTR_MAP, name)) return SVG_ATTR_MAP[name];
  const lower = name.toLowerCase();
  if (Object.hasOwn(SVG_ATTR_MAP, lower)) return SVG_ATTR_MAP[lower];
  return name.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function camelCaseSvgAttrs(attrs: unknown) {
  const out: Props = {};
  for (const [k, v] of Object.entries(attrs ?? {})) {
    out[mapSvgAttrName(k)] = v;
  }
  return out;
}

function parseRootSvgAttrs(raw: string) {
  const attrs: Record<string, string> = {};
  for (const match of raw.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
    const [, name, dq, sq] = match;
    if (!name || name === 'xmlns:xlink') continue;
    const value = dq !== undefined ? dq : sq !== undefined ? sq : '';
    attrs[mapSvgAttrName(name)] = value;
  }
  return attrs;
}

export function createReactAdgModule(React: ReactModule) {
  function Icon({ name, size = 16, class: cls, className, ...props }: IconProps & { className?: string } & Props) {
    const key = name
      .split('-')
      .map(s => s[0].toUpperCase() + s.slice(1))
      .join('');
    const geometry = icons[key as keyof typeof icons];
    if (!geometry) throw Error(`Unknown Lucide icon ${name}`);
    return React.createElement(
      'svg',
      {
        xmlns: 'http://www.w3.org/2000/svg',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: (1.75 * 24) / size,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        className: className ?? cls,
        ...props,
        'data-adg-icon': name,
      },
      geometry.map(([tag, attrs], index) => React.createElement(tag, { key: index, ...camelCaseSvgAttrs(attrs) })),
    );
  }

  function artwork(source: string, props: Props = {}, provenance?: string) {
    const match = source.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/i);
    if (!match) throw Error('Invalid SVG artwork');
    const rootAttrs = parseRootSvgAttrs(match[1]);
    const normalizedProps: Props = {};
    for (const [k, v] of Object.entries(props ?? {})) {
      if (k === 'class') normalizedProps.className = v;
      else normalizedProps[k] = v;
    }
    const merged = {
      ...rootAttrs,
      ...normalizedProps,
      ...(provenance ? { 'data-adg-art': provenance } : {}),
      dangerouslySetInnerHTML: { __html: match[2] },
    };
    return React.createElement('svg', merged);
  }

  return { Frame, Icon, registerComponent, registerArtwork, artwork };
}

function validateKey(key: unknown) {
  if (
    key !== undefined &&
    key !== null &&
    !((typeof key === 'string' && key.length > 0) || (typeof key === 'number' && Number.isFinite(key)))
  ) {
    throw Error('JSX key must be a nonempty string or finite number');
  }
}

export function createDesignJsxRuntime(React: ReactModule, realJsxRuntime: JsxRuntime, view = false) {
  const ownedWrappers = new WeakMap<object, (props: Props) => object>();
  const realJsx = (realJsxRuntime.jsx ?? realJsxRuntime.default?.jsx)!;
  const realJsxs = realJsxRuntime.jsxs ?? realJsxRuntime.default?.jsxs ?? realJsx;
  const realJsxDev = (type: unknown, props: Props | null | undefined, key: unknown, ...[isStatic]: JsxDevArgs) =>
    (isStatic ? realJsxs : realJsx)(type, props, key);
  const Fragment = React.Fragment ?? realJsxRuntime.Fragment;

  function getOwnedWrapper(type: object, owner: NonNullable<ReturnType<typeof componentOwner>>) {
    let wrapper = ownedWrappers.get(type);
    if (!wrapper) {
      const encodedOwner = JSON.stringify(owner);
      wrapper = function AdgOwnedComponent(props: Props) {
        return React.createElement('adg-owner', { 'data-o': encodedOwner }, React.createElement(type, props));
      };
      ownedWrappers.set(type, wrapper);
    }
    return wrapper;
  }

  function wrapElement(
    create: (type: unknown, props: Props | null | undefined, key: unknown, ...rest: JsxDevArgs) => object,
    type: unknown,
    props: Props | null | undefined,
    key: unknown,
    ...rest: JsxDevArgs
  ) {
    const source = rest.length >= 2 ? rest[1] : undefined;
    try {
      if (view) {
        const owner = typeof type === 'function' && componentOwner(type);
        return create(owner ? getOwnedWrapper(type as object, owner) : type, props, key, ...rest);
      }
      validateKey(key);
      if (typeof type === 'string') {
        assertStaticElement(type, props as Props | undefined);
        let nextProps = props;
        if (props && typeof props === 'object') {
          let copied: Props | null = null;
          const ensureCopy = () => (copied ??= { ...props });
          if ('class' in props && !('className' in props)) {
            ensureCopy().className = props.class;
            delete copied!.class;
          }
          const art = artworkSource(props.src ?? props.href ?? props['xlink:href']);
          if (art && !('data-adg-art' in props)) {
            ensureCopy()['data-adg-art'] = art;
          }
          if (copied) nextProps = copied;
        }
        const el = create(type, nextProps, undefined, ...rest);
        if (key != null) {
          return React.createElement('adg-key', { key, 'data-k': JSON.stringify({ key }) }, el);
        }
        return el;
      }

      if (type === Frame) {
        const el = create(type, props, key, ...rest);
        if (source) recordFrameOrigin(el, source);
        return el;
      }

      if (type === Fragment) {
        const el = create(type, props, undefined, ...rest);
        if (key != null) {
          return React.createElement('adg-key', { key, 'data-k': JSON.stringify({ key }) }, el);
        }
        return el;
      }

      if (typeof type === 'function') {
        const owner = componentOwner(type);
        const renderType = owner ? getOwnedWrapper(type, owner) : type;
        const el = create(renderType, props, key != null ? undefined : key, ...rest);
        if (key != null) {
          return React.createElement(
            'adg-key',
            { key, 'data-k': JSON.stringify({ key, ...(owner ? { owner } : {}) }) },
            el,
          );
        }
        return el;
      }

      return create(type, props, key, ...rest);
    } catch (error) {
      const failure = error as Error & { located?: boolean };
      if (!failure.located && source) {
        failure.message = `${source.fileName}:${source.lineNumber}:${source.columnNumber}: ${failure.message}`;
        failure.located = true;
      }
      throw error;
    }
  }

  return {
    Fragment,
    jsx: (type: unknown, props?: Props | null, key?: unknown) => wrapElement(realJsx, type, props, key),
    jsxs: (type: unknown, props?: Props | null, key?: unknown) => wrapElement(realJsxs, type, props, key),
    jsxDEV: (
      type: unknown,
      props: Props | null | undefined,
      key?: unknown,
      isStatic?: boolean,
      source?: SourceLocation,
      self?: unknown,
    ) => wrapElement(realJsxDev, type, props, key, isStatic, source, self),
  };
}

function injectKitMarker(props: Props | null | undefined) {
  if (!props || typeof props !== 'object') return { 'data-adg-kit': '' };
  if ('data-adg-kit' in props) return props;
  return { ...props, 'data-adg-kit': '' };
}

export function createKitJsxRuntime(realJsxRuntime: JsxRuntime) {
  const realJsx = (realJsxRuntime.jsx ?? realJsxRuntime.default?.jsx)!;
  const realJsxs = realJsxRuntime.jsxs ?? realJsxRuntime.default?.jsxs ?? realJsx;
  const realJsxDev = (type: unknown, props: Props | null | undefined, key: unknown, ...[isStatic]: JsxDevArgs) =>
    (isStatic ? realJsxs : realJsx)(type, props, key);
  const Fragment = realJsxRuntime.Fragment;

  return {
    Fragment,
    jsx: (type: unknown, props?: Props | null, key?: unknown) =>
      realJsx(type, typeof type === 'string' ? injectKitMarker(props) : props, key),
    jsxs: (type: unknown, props?: Props | null, key?: unknown) =>
      realJsxs(type, typeof type === 'string' ? injectKitMarker(props) : props, key),
    jsxDEV: (
      type: unknown,
      props: Props | null | undefined,
      key?: unknown,
      isStatic?: boolean,
      source?: SourceLocation,
      self?: unknown,
    ) => realJsxDev(type, typeof type === 'string' ? injectKitMarker(props) : props, key, isStatic, source, self),
  };
}

export function wrapKitCreateElement(realCreateElement: ElementFactory) {
  return function adgKitCreateElement(type: unknown, props?: Props | null, ...children: unknown[]) {
    return realCreateElement(type, typeof type === 'string' ? injectKitMarker(props) : props, ...children);
  };
}

function flattenFrameResults(value: unknown, Fragment: unknown, out: unknown[] = []): unknown[] {
  if (value == null || typeof value === 'boolean') return out;
  if (Array.isArray(value)) {
    for (const item of value) flattenFrameResults(item, Fragment, out);
    return out;
  }
  if (typeof value === 'object' && (value as FrameElement).type === Fragment) {
    flattenFrameResults((value as FrameElement).props?.children, Fragment, out);
    return out;
  }
  out.push(value);
  return out;
}

function separateHeadResources(html: string) {
  if (!html.includes('precedence=') && !html.includes('rel="preload"')) return { html };
  const ranges = parseFragment(html, { sourceCodeLocationInfo: true })
    .childNodes.filter((node): node is DefaultTreeAdapterTypes.Element => {
      if (
        (node as DefaultTreeAdapterTypes.Element).tagName !== 'style' &&
        (node as DefaultTreeAdapterTypes.Element).tagName !== 'link'
      )
        return false;
      const element = node as DefaultTreeAdapterTypes.Element;
      const attrs = new Map(element.attrs.map(({ name, value }) => [name, value]));
      // React 19 hoists image hints ahead of the rendered component.
      if (element.tagName === 'link' && attrs.get('rel') === 'preload' && attrs.get('as') === 'image')
        return !!(attrs.get('href') || attrs.get('imagesrcset'));
      const precedence = attrs.get('data-precedence') ?? attrs.get('precedence');
      return (
        !!precedence &&
        (element.tagName === 'style'
          ? !!(attrs.get('data-href') ?? attrs.get('href'))
          : attrs.get('rel') === 'stylesheet' && !!attrs.get('href'))
      );
    })
    .map(node => node.sourceCodeLocation!);
  if (!ranges.length) return { html };
  let content = '',
    kitResources = '',
    offset = 0;
  for (const { startOffset, endOffset } of ranges) {
    content += html.slice(offset, startOffset);
    kitResources += html.slice(startOffset, endOffset);
    offset = endOffset;
  }
  return { html: content + html.slice(offset), kitResources };
}

export function renderReactFrames(
  mod: { default: () => unknown },
  {
    React,
    ReactDOMServer,
    relativeFile,
    allowEmpty,
  }: {
    React: Pick<ReactModule, 'Fragment'>;
    ReactDOMServer: RendererModule;
    relativeFile: string;
    allowEmpty?: boolean;
  },
) {
  const renderToStaticMarkup = ReactDOMServer.renderToStaticMarkup ?? ReactDOMServer.default?.renderToStaticMarkup;
  if (typeof renderToStaticMarkup !== 'function') {
    throw Error('Kit engine "react" requires react-dom/server renderToStaticMarkup');
  }

  const rawValue = mod.default();
  const items = flattenFrameResults(rawValue, React.Fragment);
  if (!items.length && !allowEmpty) {
    throw Error(`${relativeFile}: default export must return at least one Frame`);
  }

  const prevError = console.error;
  console.error = (...args) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) {
      return;
    }
    return prevError.apply(console, args);
  };

  try {
    return items.flatMap(item => {
      if (!item || typeof item !== 'object' || (item as FrameElement).type !== Frame) {
        throw Error('Default export must return named Frames');
      }
      return frameCases(((item as FrameElement).props ?? {}) as FrameProps).map(({ children, ...frameProps }) => {
        const rawHtml = renderToStaticMarkup(children ?? null);
        const frame = { frame: true, ...frameProps, ...separateHeadResources(unwrapAdgMarkers(rawHtml)) };
        transferFrameOrigin(item, frame);
        return frame;
      });
    });
  } finally {
    console.error = prevError;
  }
}
