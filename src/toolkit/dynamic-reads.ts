import { AsyncLocalStorage } from 'node:async_hooks';

const reads = new AsyncLocalStorage<{ dynamic: boolean }>();
const mark = () => {
  const observation = reads.getStore();
  if (observation) observation.dynamic = true;
};
const observe = <This, Args extends unknown[], Result>(fn: (this: This, ...args: Args) => Result) =>
  function (this: This, ...args: Args) {
    mark();
    return Reflect.apply(fn, this, args);
  };
const methods = <T extends object>(object: T, names: (keyof T & string)[], properties: PropertyKey[] = []) => {
  const wrappers = new Map<PropertyKey, (...args: unknown[]) => unknown>(
    names.map(name => [name, observe((object[name] as (...args: unknown[]) => unknown).bind(object))]),
  );
  return new Proxy(object, {
    get(target, key) {
      if (wrappers.has(key)) return wrappers.get(key);
      if (properties.includes(key)) mark();
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};

const ADG_READS = '__adgBuildDynamicReads';
const now = observe(Date.now),
  random = observe(Math.random);
const environment = new Proxy(process.env, {
  get(target, key) {
    mark();
    return Reflect.get(target, key);
  },
  has(target, key) {
    mark();
    return Reflect.has(target, key);
  },
  ownKeys(target) {
    mark();
    return Reflect.ownKeys(target);
  },
});
const clockAndRandom = {
  Date: new Proxy(Date, {
    apply(target, self, args) {
      mark();
      return Reflect.apply(target, self, args);
    },
    construct(target, args, newTarget) {
      if (!args.length) mark();
      return Reflect.construct(target, args, newTarget);
    },
    get(target, key) {
      return key === 'now' ? now : Reflect.get(target, key);
    },
  }),
  Math: new Proxy(Math, { get: (target, key) => (key === 'random' ? random : Reflect.get(target, key)) }),
  performance: methods(performance, ['now'], ['timeOrigin']),
  crypto: methods(crypto, ['randomUUID', 'getRandomValues']),
};
const browserGlobals = new Set<PropertyKey>([
  'window',
  'document',
  'self',
  'navigator',
  'localStorage',
  'sessionStorage',
]);
const hostGlobal = new Proxy(globalThis, {
  get(target, key) {
    if (Object.hasOwn(clockAndRandom, key)) return clockAndRandom[key as keyof typeof clockAndRandom];
    if (key === 'global' || key === 'globalThis') return hostGlobal;
    if (key === 'process') return hostProcess;
    const value = Reflect.get(target, key);
    if (key !== '__adgKitVendor' && (!browserGlobals.has(key) || value !== undefined)) mark();
    return value;
  },
  set(target, key, value) {
    mark();
    return Reflect.set(target, key, value);
  },
  has(target, key) {
    mark();
    return Reflect.has(target, key);
  },
});
const hostProcess = new Proxy(process, {
  get(target, key) {
    if (key === 'env') return environment;
    mark();
    return Reflect.get(target, key);
  },
});
(globalThis as typeof globalThis & { [ADG_READS]?: object })[ADG_READS] ??= Object.freeze({
  ...clockAndRandom,
  environment,
  hostGlobal,
  hostProcess,
});

// Why: esbuild define replaces only unshadowed globals, keeping the wrappers attached to vendor closures after load.
export const dynamicDefines = Object.fromEntries(
  ['Date', 'Math', 'performance', 'crypto'].flatMap(name =>
    ['', 'globalThis.', 'global.'].map(prefix => [prefix + name, `globalThis.${ADG_READS}.${name}`]),
  ),
);

export const sourceDynamicDefines = {
  ...dynamicDefines,
  globalThis: `globalThis.${ADG_READS}.hostGlobal`,
  global: `globalThis.${ADG_READS}.hostGlobal`,
  process: `globalThis.${ADG_READS}.hostProcess`,
};

export function observeBuildReads<T>(work: () => T) {
  const observation = { dynamic: false };
  return Promise.resolve(reads.run(observation, work)).then(value => ({ value, dynamic: observation.dynamic }));
}
