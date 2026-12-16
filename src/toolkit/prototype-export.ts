// Runs inside the sandbox. Only the requested raster leaves the prototype.
export function prototypeExport() {
  document.currentScript?.remove();
  async function capture(scale: number) {
    await document.fonts.ready;
    const width = innerWidth,
      height = innerHeight;
    if (width * height * scale ** 2 > 16777216 || Math.max(width, height) * scale > 8192) throw new Error();
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    // XMLSerializer omits shadow trees. Flatten open component roots into scoped
    // markup, preserving current form values and canvas pixels inside each root.
    let scope = 0;
    function copyState(source: ParentNode, target: ParentNode) {
      const nodes = target.querySelectorAll('*');
      source.querySelectorAll('*').forEach((node, i) => {
        const copy = nodes[i];
        const shadow = node.shadowRoot;
        if (shadow) {
          const id = String(++scope);
          const fragment = document.createDocumentFragment();
          for (const child of shadow.childNodes) fragment.append(child.cloneNode(true));
          copyState(shadow, fragment);
          for (const slot of fragment.querySelectorAll('slot')) {
            const assigned = Array.from(copy.childNodes).filter(
              child => (child instanceof Element ? child.slot : '') === slot.name,
            );
            if (assigned.length) slot.replaceChildren(...assigned);
          }
          copy.setAttribute('data-adg-shadow', id);
          copy.replaceChildren(fragment);
          const css = [...shadow.styleSheets, ...shadow.adoptedStyleSheets]
            .flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText))
            .join('\n')
            .replace(/:host(?:\(([^)]+)\))?(?![-\w])/g, ':scope$1');
          for (const style of copy.querySelectorAll('style:not([data-adg-sheet])')) style.remove();
          const sheet = document.createElement('style');
          sheet.setAttribute('data-adg-sheet', '');
          sheet.textContent = '@scope ([data-adg-shadow="' + id + '"]) to ([data-adg-shadow]) {' + css + '}';
          copy.prepend(sheet);
        }
        if (node instanceof HTMLInputElement) {
          copy.setAttribute('value', node.type === 'password' ? '•'.repeat(node.value.length) : node.value);
          copy.toggleAttribute('checked', node.checked);
        } else if (node instanceof HTMLTextAreaElement) copy.textContent = node.value;
        else if (node instanceof HTMLOptionElement) copy.toggleAttribute('selected', node.selected);
        else if (node instanceof HTMLCanvasElement || node instanceof HTMLVideoElement) {
          let bitmap: HTMLCanvasElement;
          if (node instanceof HTMLCanvasElement) bitmap = node;
          else {
            bitmap = document.createElement('canvas');
            bitmap.width = node.videoWidth;
            bitmap.height = node.videoHeight;
            if (!bitmap.width) return;
            bitmap.getContext('2d')!.drawImage(node, 0, 0);
          }
          const image = document.createElement('img');
          image.src = bitmap.toDataURL();
          const style = getComputedStyle(node);
          for (const name of style) image.style.setProperty(name, style.getPropertyValue(name));
          copy.replaceWith(image);
        } else if (node instanceof HTMLImageElement) {
          copy.removeAttribute('loading');
          copy.removeAttribute('srcset');
          copy.setAttribute('src', node.currentSrc || node.src);
        }
        if (node instanceof HTMLElement && node !== document.scrollingElement && (node.scrollTop || node.scrollLeft)) {
          for (const child of copy.children) {
            if (!(child instanceof HTMLElement || child instanceof SVGElement)) continue;
            child.style.translate = -node.scrollLeft + 'px ' + -node.scrollTop + 'px';
          }
        }
        if (node instanceof HTMLElement || node instanceof SVGElement) {
          const style = (copy as HTMLElement).style;
          for (const animation of node.getAnimations()) {
            if (!(animation.effect instanceof KeyframeEffect)) continue;
            const computed = getComputedStyle(node);
            for (const frame of animation.effect.getKeyframes())
              for (const prop of Object.keys(frame)) {
                const name = prop.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
                const value = computed.getPropertyValue(name);
                if (value) style.setProperty(name, value, 'important');
              }
          }
        }
      });
    }
    copyState(document.documentElement, root);
    root.querySelectorAll('script,noscript,meta[http-equiv],iframe,object,embed,base,link').forEach(e => e.remove());
    const style = document.createElement('style');
    style.textContent =
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    root.querySelector('head')!.append(style);
    // A foreignObject has no HTML viewport background propagation. Keep negative layers above the body paint.
    root.querySelector('body')!.style.isolation = 'isolate';
    root.style.width = width + 'px';
    root.style.height = height + 'px';
    const html = new XMLSerializer().serializeToString(root);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="${-scrollX}" y="${-scrollY}" width="${width}" height="${height}">${html}</foreignObject></svg>`;
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    // WebKit can finish decoding the outer SVG before embedded bitmaps have painted.
    if (html.includes('data:image/')) {
      await new Promise(resolve => setTimeout(resolve, 400));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    }
    return new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
  }
  addEventListener('message', (event: MessageEvent) => {
    const port = event.ports[0];
    if (
      event.source !== parent ||
      !port ||
      event.data?.type !== 'adg-export' ||
      ![1, 2, 3, 4].includes(event.data.scale)
    )
      return;
    capture(event.data.scale)
      .then(
        blob => port.postMessage(blob),
        () => port.postMessage(null),
      )
      .finally(() => port.close());
  });
}
