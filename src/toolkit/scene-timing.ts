import type { CDPSession } from 'playwright';
import type { Theme } from './theme.ts';

type Mark = { action: string; atMs: number; downMs?: number };

export interface TaskCapture {
  viewport: string;
  theme: Theme;
  locale: string;
  actions: string[];
  marks?: Mark[];
}

// Chromium injects this into an isolated world before each document, including navigations.
function listen(emit: (payload: string) => void) {
  if (window !== window.top) return;
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click', 'keydown', 'input']) {
    window.addEventListener(
      type,
      event => {
        if (event.isTrusted) emit(type + ' ' + (performance.timeOrigin + event.timeStamp));
      },
      { capture: true, passive: true },
    );
  }
}

const events: Record<string, string> = { hover: 'pointermove', click: 'click', press: 'keydown', fill: 'input' };

export async function observeInputs(protocol: CDPSession, marks: Mark[]) {
  const name = 'adgTiming';
  let start = 0;
  let current: { action: string; atMs?: number; downMs?: number; upMs?: number } | undefined;
  protocol.on('Runtime.bindingCalled', event => {
    if (event.name !== name || !current || current.atMs !== undefined) return;
    const [type, stamp] = event.payload.split(' ');
    const ms = Math.round(Number(stamp) - start);
    if (!Number.isSafeInteger(ms) || ms < 0) return;
    if (type === events[current.action]) current.atMs = ms;
    else if (current.action === 'click' && type === 'pointerdown') current.downMs = ms;
    else if (current.action === 'click' && type === 'pointerup') current.upMs = ms;
  });
  await protocol.send('Page.enable');
  await protocol.send('Runtime.enable');
  await protocol.send('Runtime.addBinding', { name, executionContextName: name });
  await protocol.send('Page.addScriptToEvaluateOnNewDocument', {
    worldName: name,
    source: `(${listen.toString()})(${name})`,
  });
  return {
    start() {
      start = Date.now();
    },
    begin(action: string) {
      current = { action };
    },
    async end() {
      if (!current) return;
      // Playwright can resolve a fill before our separate CDP session delivers the input event.
      if (current.action !== 'waitFor' && current.atMs === undefined) await protocol.send('Runtime.getIsolateId');
      const { action, downMs, upMs } = current;
      // A navigation can dispose the old document between a trusted release and its click.
      const atMs = action === 'waitFor' ? Date.now() - start : (current.atMs ?? upMs);
      if (atMs !== undefined) marks.push({ action, atMs, ...(downMs !== undefined ? { downMs } : {}) });
      current = undefined;
    },
  };
}
