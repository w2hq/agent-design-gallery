import { tokenize, tokenTypes } from 'css-tree';
import type { Page } from 'playwright';

// In a scaled embedded browser a sandbox can see a larger CSS viewport than its frame.
function fixViewport(css: string, width: number, height: number) {
  const sizes: Record<string, number> = {
    w: width,
    h: height,
    min: Math.min(width, height),
    max: Math.max(width, height),
  };
  let result = '',
    offset = 0;
  tokenize(css, (type, start, end) => {
    if (type !== tokenTypes.Dimension) return;
    const value = css.slice(start, end).toLowerCase();
    const unit = /[dls]?v(w|h|min|max)$/.exec(value);
    if (!unit) return;
    result += css.slice(offset, start) + (parseFloat(value) * sizes[unit[1]]) / 100 + 'px';
    offset = end;
  });
  return result + css.slice(offset);
}

// Only replay a static document if the browser reproduces the captured pixels without scripts.
export async function staticPreview(page: Page, png: Buffer) {
  const { width, height } = page.viewportSize()!;
  const sheets = await page.locator('style').allTextContents();
  const html = await page.evaluate(
    styles => {
      const root = document.documentElement.cloneNode(true) as HTMLElement;
      for (const node of root.querySelectorAll('script, noscript, meta[http-equiv], iframe, object, embed, base, link'))
        node.remove();
      for (const node of [root, ...root.querySelectorAll('*')])
        for (const name of node.getAttributeNames()) if (name.startsWith('on')) node.removeAttribute(name);
      root.querySelectorAll('style').forEach((sheet, i) => {
        sheet.textContent = styles[i];
      });
      root.style.width = innerWidth + 'px';
      root.style.height = innerHeight + 'px';
      const style = document.createElement('style');
      style.textContent =
        '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
      root.querySelector('head')!.append(style);
      return '<!doctype html>' + root.outerHTML;
    },
    sheets.map(sheet => fixViewport(sheet, width, height)),
  );
  const uri = 'data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64');
  const check = await page.context().newPage();
  await check.setContent(
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src data:; style-src 'unsafe-inline'; img-src data:; font-src data:"><iframe sandbox style="position:fixed;inset:0;width:100%;height:100%;border:0" src="${uri}"></iframe>`,
    { timeout: 3000 },
  );
  const replay = await check.screenshot({ timeout: 3000 });
  return replay.equals(png) ? uri : undefined;
}
