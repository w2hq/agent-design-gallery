import { dataFetch, isUnauthorized } from './auth.js';
import { viewerBase } from './view-route.js';

const url = new URL(location.href);
const root = viewerBase(url.pathname);
const home =
  [root, root + 'index.html'].includes(url.pathname) &&
  [...url.searchParams.keys()].every(key => key === 'show' || key === 'mode');
let config;
if (home) {
  try {
    const route = url.searchParams.has('show') ? 'explore' : 'explore?covers';
    let response = await dataFetch(route);
    if (response.status === 409) response = await dataFetch(route);
    if (response.ok) config = await response.json();
    else if (response.status !== 404) throw Error((await response.json()).error);
  } catch (error) {
    if (!isUnauthorized()) console.error(error);
  }
}
if (config) {
  document.documentElement.dataset.theme = 'light';
  document.documentElement.style.colorScheme = 'light';
  document.documentElement.lang = 'zh-CN';
  const sheets = ['explore', 'explore-split', 'explore-variants'].map(
    name =>
      new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = name + '.css';
        link.onload = resolve;
        link.onerror = reject;
        document.head.append(link);
      }),
  );
  const { start } = await import('./explore.js');
  await Promise.all(sheets);
  start(config);
} else if (!isUnauthorized()) {
  await import('./app.js');
}
