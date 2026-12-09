import { launch } from './browser.ts';

export function createArchBrowser({ launchBrowser = launch, idleMs = 30000 } = {}) {
  let pending: ReturnType<typeof launch> | null | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    active = 0,
    closed = false,
    disposing = Promise.resolve();
  function dispose() {
    const current = pending;
    pending = null;
    if (current)
      disposing = disposing.then(async () => {
        const browser = await current.catch(() => null);
        await browser?.close();
      });
    return disposing;
  }
  return {
    async run<T>(build: (browser: Awaited<ReturnType<typeof launch>>) => T | Promise<T>) {
      if (closed) throw Error('Architecture browser is closed');
      clearTimeout(timer);
      active++;
      try {
        await disposing;
        if (closed) throw Error('Architecture browser is closed');
        if (!pending) {
          const attempt = Promise.resolve().then(launchBrowser);
          pending = attempt;
          attempt.then(
            browser =>
              browser.on('disconnected', () => {
                if (pending === attempt) pending = null;
              }),
            () => {
              if (pending === attempt) pending = null;
            },
          );
        }
        return await build(await pending);
      } finally {
        active--;
        if (!closed && !active) {
          timer = setTimeout(() => {
            dispose().catch(() => {});
          }, idleMs);
          timer.unref();
        }
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      return dispose();
    },
  };
}
