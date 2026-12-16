import type { TaskItem, Media, Role } from './task-contract.ts';
import type { ReviewControls, ZoomView } from './review-controls.ts';

export interface StageState {
  mode: string;
  film: boolean;
  crop: boolean;
  split: number;
  pair: string;
}

export function taskStage(
  row: TaskItem,
  visible: Role[],
  state: StageState,
  controls: ReviewControls,
  labels: Record<string, string>,
  glyph: (name: string) => SVGSVGElement,
  prototype: (role: Role) => void,
  feedback: (message: string) => void,
) {
  const views = document.getElementById('views')!;
  const overview = document.getElementById('media-info')!;
  const multiple = visible.length > 1 && state.mode !== 'difference';
  const inlineTools = !multiple;
  const layers = new Map<string, Media>(visible.map(role => [role, row.sides[role]!]));
  if (row.difference && state.mode === 'difference') layers.set('difference', { image: row.difference });
  const pair = visible;
  const images = new Map<string, HTMLImageElement>();
  const videos: HTMLVideoElement[] = [];
  const filename = (role: string) => row.id + '-' + role + '.png';
  const { openZoom, embeddedPng, exportPng } = controls;
  const make = <T extends keyof HTMLElementTagNameMap>(tag: T, name?: string) => {
    const node = document.createElement(tag);
    if (name) node.className = name;
    return node;
  };
  for (const [role, media] of layers) {
    if (!media.image) continue;
    const img = new Image();
    img.alt = row.title + ' · ' + labels[role];
    img.src = media.image;
    images.set(role, img);
  }
  const preview = document.getElementById('preview-' + row.id)?.textContent;
  function htmlPreview(image: HTMLImageElement) {
    const frame = make('iframe', 'html-preview');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.inert = true;
    frame.style.colorScheme = Object.values(row.sides)[0].capture!.theme;
    frame.referrerPolicy = 'no-referrer';
    frame.width = String(image.naturalWidth);
    frame.height = String(image.naturalHeight);
    frame.src = preview!;
    return frame;
  }
  const zoom: ZoomView = {
    labels: row.labels,
    title: document.getElementById('subject')!,
    theme: document.documentElement.dataset.theme!,
    sides: [...images.keys()],
    size(mode) {
      const list = mode === 'compare' ? [...images.values()] : [images.get(mode)!];
      return {
        width: Math.max(...list.map(img => img.naturalWidth)),
        height: Math.max(...list.map(img => img.naturalHeight)),
      };
    },
    plane(which) {
      const image = images.get(which)!;
      if (preview) {
        const box = make('div', 'zoom-html');
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', image.alt);
        box.append(htmlPreview(image));
        return box;
      }
      const clone = image.cloneNode() as HTMLImageElement;
      clone.removeAttribute('style');
      clone.style.width = 'calc(' + image.naturalWidth + 'px * var(--preview-scale))';
      return clone;
    },
    png: role => embeddedPng(images.get(role)!.src),
    filename,
  };
  function enlarge(button: HTMLElement, role: string) {
    zoom.theme = document.documentElement.dataset.theme!;
    openZoom(zoom, button, { mode: role });
  }
  const dimensions = new Map<string, string>();
  function caption(role: string, canExport: boolean) {
    const caption = make('figcaption'),
      badge = make('span', 'side');
    badge.dataset.role = role;
    const name = make('span');
    name.textContent = role === 'difference' ? '像素差异 · 颜色越深，差异越大' : labels[role];
    badge.title = name.textContent;
    badge.append(
      glyph(
        role === 'before'
          ? 'History'
          : role === 'implemented'
            ? 'Monitor'
            : role === 'difference'
              ? 'Blend'
              : 'PenTool',
      ),
      name,
    );
    caption.append(badge, make('span', 'magnification'));
    if (canExport) {
      const buttons = (document.getElementById('png-actions') as HTMLTemplateElement).content.cloneNode(
        true,
      ) as DocumentFragment;
      for (const b of buttons.querySelectorAll<HTMLButtonElement>('button')) {
        const title = b.dataset.png === 'copy' ? '复制图片' : '下载图片';
        b.title = title;
        b.setAttribute('aria-label', labels[role] + ' · ' + title);
        b.onclick = () => exportPng(b, () => embeddedPng(images.get(role)!.src), filename(role));
      }
      caption.append(buttons);
    }
    return caption;
  }
  function slider(stage: HTMLElement) {
    const handle = make('div', 'split-handle');
    handle.append(glyph('ChevronsLeftRight'));
    const input = make('input', 'wipe');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '0.1';
    input.value = String(state.split);
    input.setAttribute('aria-label', '滑动对照');
    const update = () => {
      state.split = Number(input.value);
      stage.style.setProperty('--split', input.value + '%');
      input.setAttribute('aria-valuetext', labels[pair[0]] + ' ' + Math.round(state.split) + '%');
    };
    input.oninput = update;
    update();
    stage.append(handle, input);
  }
  type Plane = { frame: HTMLElement; stage: HTMLElement; width: number; height: number };
  const sizes = new Map<HTMLElement, Plane>();
  function fit() {
    const visible = [...sizes].filter(([, p]) => p.width && p.height);
    const scales = visible.map(([figure, p]) =>
      Math.min(figure.clientWidth / p.width, (figure.clientHeight - (inlineTools ? 0 : 38)) / p.height),
    );
    const common = Math.min(...scales);
    if (common <= 0 || !visible.length) return;
    const labels = [...layers.keys()].flatMap(key => dimensions.get(key) ?? []);
    const mixed = new Set(labels).size > 1;
    const sameScale = document.documentElement.dataset.scale !== 'false';
    overview.textContent = mixed ? '' : (labels[0] ?? '');
    visible.forEach(([, p], i) => {
      const ratio = sameScale && mixed ? common : scales[i];
      if (preview) p.stage.style.setProperty('--preview-scale', String(ratio));
      p.frame.style.width = Math.max(1, Math.round(p.width * ratio)) + 'px';
      p.stage.style.height = Math.max(1, Math.round(p.height * ratio)) + 'px';
      const caption = p.frame.querySelector('.magnification');
      if (caption)
        caption.textContent = mixed ? p.width + ' × ' + p.height + ' · ' + Math.round(100 * ratio) + '%' : '';
    });
  }
  const observer = new ResizeObserver(fit);
  function show(roles: string[]) {
    const role = roles[0],
      split = roles.length === 2;
    const figure = make('figure', split ? 'overlay' : '');
    const frame = make('div', 'frame');
    const stage = make('div', 'art');
    figure.append(frame);
    frame.append(stage);
    views.append(figure);
    const plane = { frame, stage, width: 0, height: 0 };
    sizes.set(figure, plane);
    observer.observe(figure);
    const loaded = (visual: HTMLImageElement | HTMLVideoElement, key: string) => {
      if (!visual.isConnected) return;
      const width = visual instanceof HTMLImageElement ? visual.naturalWidth : visual.videoWidth;
      const height = visual instanceof HTMLImageElement ? visual.naturalHeight : visual.videoHeight;
      const box = Array.isArray(row.focus) ? row.focus : row.focus?.[key as keyof TaskItem['sides']];
      let [x, y, w, h] = box && state.crop ? box : [0, 0, width, height];
      if (x + w > width || y + h > height) {
        [x, y, w, h] = [0, 0, width, height];
        feedback('局部范围超出画面，已显示全图。');
      }
      dimensions.set(key, w + ' × ' + h);
      visual.dataset.box = [x, y, w, h].join(',');
      visual.dataset.role = key;
      if (key === role) {
        plane.width = w;
        plane.height = h;
        fit();
      }
      visual.style.width = (width / w) * 100 + '%';
      visual.style.height = (height / h) * 100 + '%';
      visual.style.left = (-x / w) * 100 + '%';
      visual.style.top = (-y / h) * 100 + '%';
      if (preview && visual instanceof HTMLImageElement) visual.after(htmlPreview(visual));
      visual.classList.add('ready');
    };
    for (const key of roles) {
      const media = layers.get(key)!;
      const title = row.title + ' · ' + labels[key];
      const video = state.film || !media.image ? media.video : undefined;
      if (split) {
        if (key === role) {
          const head = make('div', 'split-title');
          head.append(caption(key, false), caption(roles[1], false));
          frame.prepend(head);
        }
      } else {
        const head = caption(key, Boolean(images.has(key) && !video));
        if (inlineTools) {
          document.getElementById('png-tools')!.append(...head.querySelectorAll('button'));
          head.hidden = true;
          frame.prepend(head);
        } else frame.prepend(head);
      }
      const layer = make('div', 'layer');
      stage.append(layer);
      if (video) {
        const v = make('video');
        v.dataset.role = key;
        v.setAttribute('aria-label', title);
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        const status = make('span', 'loading');
        status.textContent = '正在加载回放…';
        layer.append(status);
        v.onloadeddata = () => {
          status.remove();
          loaded(v, key);
        };
        v.onerror = () => {
          status.textContent = '回放加载失败';
        };
        videos.push(v);
        layer.append(v);
        v.src = video;
      } else if (media.image) {
        const img = images.get(key)!;
        layer.append(img);
        img.onerror = () => feedback('无法显示图片，请检查图片格式。');
        if (img.complete && img.naturalWidth) loaded(img, key);
        else img.onload = () => loaded(img, key);
        if (!split) {
          const b = make('button', 'open-image');
          b.type = 'button';
          b.setAttribute('aria-label', '放大' + title);
          b.append(glyph('ZoomIn'));
          b.onclick = () => enlarge(b, key);
          stage.append(b);
        }
      } else if (media.prototype) {
        const b = make('button', 'pill primary');
        b.type = 'button';
        b.append(glyph('MousePointer2'), '打开交互原型');
        b.onclick = () => prototype(key as Role);
        stage.classList.add('prototype-only');
        stage.append(b);
        plane.width = 660;
        plane.height = 340;
        fit();
      }
    }
    if (split) slider(stage);
  }
  views.replaceChildren();
  overview.textContent = '';
  const selected = state.mode === 'difference' ? ['difference'] : visible;
  views.dataset.count = String(state.mode === 'split' ? 1 : selected.length);
  views.classList.toggle('solo', !multiple);
  if (state.mode === 'split') show(pair);
  else for (const role of selected) show([role]);
  return {
    videos,
    fit,
    close() {
      observer.disconnect();
      sizes.clear();
    },
  };
}
