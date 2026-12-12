import type { ReviewControls, ZoomView } from './review-controls.ts';
import type { Task, Media } from './task-review.ts';

export function mountTask({ exportPng, embeddedPng, openZoom }: ReviewControls) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const { items } = JSON.parse(el('adg-task-v1').textContent!) as Task;
  const links = [...document.querySelectorAll<HTMLAnchorElement>('nav a')];
  const labels: Record<string, string> = {
    before: '改动前',
    approved: '已选设计',
    proposal: '设计方案',
    implemented: '实际实现',
    difference: '像素差异',
  };
  let index = 0;
  const dialog = el<HTMLDialogElement>('experience');
  const button = (label: string, action: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = action;
    return b;
  };

  function tryPrototype(url: string, title: string) {
    const frame = document.createElement('iframe');
    frame.title = title;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.src = url;
    if (el('play').textContent === '暂停') el('play').click();
    el('experience-name').textContent = title;
    dialog.append(frame);
    el('close').onclick = () => dialog.close();
    el('reset').onclick = () => {
      frame.src = url;
    };
    dialog.onclose = () => frame.remove();
    dialog.showModal();
  }

  function playback(videos: HTMLVideoElement[]) {
    const play = el('play'),
      seek = el<HTMLInputElement>('progress'),
      rate = el('rate');
    el('player').hidden = !videos.length;
    if (!videos.length) {
      play.onclick = seek.oninput = rate.onclick = el('replay').onclick = null;
      return;
    }
    let playing = false;
    const time = el('time');
    time.textContent = '0.00 s';
    const duration = () => Math.max(...videos.map(v => v.duration || 0));
    const now = () => Math.max(...videos.map(v => v.currentTime));
    const pause = () => {
      playing = false;
      videos.forEach(v => v.pause());
      play.textContent = '播放';
    };
    const fail = () => {
      if (!videos[0].isConnected) return;
      pause();
      el('feedback').textContent = '无法播放，请检查录屏文件和浏览器格式支持。';
    };
    const jump = (time: number) => {
      for (const v of videos) {
        v.currentTime = Math.min(time, v.duration || time);
        if (playing && time < v.duration && v.paused) void v.play().catch(fail);
      }
    };
    const start = () => {
      if (duration() && now() >= duration()) jump(0);
      playing = true;
      for (const v of videos)
        if (!v.duration || v.currentTime < v.duration)
          void v.play().catch(error => {
            if (playing || error.name !== 'AbortError') fail();
          });
      play.textContent = '暂停';
    };
    seek.value = '0';
    rate.textContent = '1×';
    play.onclick = () => (playing ? pause() : start());
    for (const video of videos) {
      video.onerror = fail;
      video.onended = () => {
        if (video.isConnected && videos.every(v => v.ended || v.currentTime >= v.duration)) pause();
      };
      video.ontimeupdate = () => {
        if (video.isConnected && duration()) {
          seek.value = String(now() / duration());
          time.textContent = now().toFixed(2) + ' s';
        }
      };
    }
    seek.oninput = () => {
      if (duration()) jump(Number(seek.value) * duration());
    };
    el('replay').onclick = () => {
      jump(0);
      start();
    };
    rate.onclick = () => {
      const speed = videos[0].playbackRate === 1 ? 0.5 : 1;
      videos.forEach(v => (v.playbackRate = speed));
      rate.textContent = speed + '×';
    };
  }

  function show() {
    const selected = items.findIndex(item => '#' + item.id === location.hash);
    index = Math.max(0, selected);
    const row = items[index];
    if (dialog.open) dialog.close();
    if (el<HTMLDialogElement>('frame-zoom').open) el<HTMLDialogElement>('frame-zoom').close();
    links.forEach((link, i) =>
      i === index ? link.setAttribute('aria-current', 'step') : link.removeAttribute('aria-current'),
    );
    links[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el('subject').textContent = row.title;
    el('count').textContent = index + 1 + ' / ' + items.length;
    el<HTMLButtonElement>('prev').disabled = index === 0;
    el<HTMLButtonElement>('next').disabled = index === items.length - 1;
    el('note').textContent = row.note ?? '';
    const messages: Record<string, string | undefined> = {
      gap: row.gap,
      'missing-implementation': '还没有对应的实现。',
      'missing-recording': '实现缺少动效录屏。',
      'missing-image': '实现缺少对应截图。',
      'size-mismatch': '两张截图的尺寸不一致，已跳过像素对比。',
    };
    el('gap').textContent = (row.attention ?? []).map(item => messages[item]).join(' ');
    const all = new Map<string, Media>(Object.entries(row.sides));
    const images = new Map<string, HTMLImageElement>();
    if (row.difference) all.set('difference', { image: row.difference });
    for (const [role, entry] of all)
      if (entry.image) {
        const image = new Image();
        image.alt = row.title + ' · ' + labels[role];
        image.src = entry.image;
        images.set(role, image);
      }
    const modes = el('modes'),
      actions = el('actions'),
      views = el('views');
    const choices = new Map<string, HTMLButtonElement>();
    const multiple = Object.keys(row.sides).length > 1;
    let focus = Boolean(row.focus);
    let mode = multiple ? 'compare' : Object.keys(row.sides)[0];
    let film = [...all.values()].some(m => m.video) && !images.size;
    const filename = (role: string) => row.id + '-' + role + '.png';
    const zoomView: ZoomView = {
      title: el('subject'),
      theme: document.documentElement.dataset.theme!,
      sides: [...images.keys()],
      size(which) {
        const list = which === 'compare' ? [...images.values()] : [images.get(which)!];
        return {
          width: Math.max(...list.map(i => i.naturalWidth)),
          height: Math.max(...list.map(i => i.naturalHeight)),
        };
      },
      plane(side) {
        const img = images.get(side)!;
        const clone = img.cloneNode() as HTMLImageElement;
        clone.removeAttribute('style');
        clone.style.width = 'calc(' + img.naturalWidth + 'px * var(--preview-scale))';
        return clone;
      },
      png: role => embeddedPng(images.get(role)!.src),
      filename,
    };
    function render() {
      for (const video of views.querySelectorAll('video')) video.pause();
      views.replaceChildren();
      actions.replaceChildren();
      el('feedback').textContent = '';
      for (const [value, b] of choices) b.setAttribute('aria-pressed', String(value === mode));
      const videos: HTMLVideoElement[] = [];
      const selected = [...all].filter(([role]) => (mode === 'compare' ? role !== 'difference' : mode === role));
      let hasVisual = false;
      for (const [role, media] of selected) {
        const figure = document.createElement('figure');
        const caption = document.createElement('figcaption');
        caption.textContent = role === 'difference' ? '像素差异 · 颜色越深，差异越大' : labels[role];
        const title = row.title + ' · ' + labels[role];
        if (media.prototype && (media.image || media.video))
          caption.append(button('交互体验', () => tryPrototype(media.prototype!, title)));
        const image = images.get(role);
        const stage = document.createElement('div');
        stage.className = 'media';
        let visual: HTMLImageElement | HTMLVideoElement | undefined = image;
        if (media.video && (film || !image)) {
          const video = document.createElement('video');
          video.setAttribute('aria-label', title);
          video.muted = true;
          video.playsInline = true;
          video.src = media.video;
          videos.push(video);
          visual = video;
          video.onclick = () => el('play').click();
          video.preload = 'auto';
        } else if (image) {
          const png = el<HTMLTemplateElement>('png-actions').content.cloneNode(true) as DocumentFragment;
          for (const b of png.querySelectorAll<HTMLButtonElement>('button')) {
            b.setAttribute('aria-label', labels[role] + (b.dataset.png === 'copy' ? ' · 复制图片' : ' · 下载图片'));
            b.onclick = () => exportPng(b, () => embeddedPng(image.src), filename(role));
          }
          caption.append(png);
          const enlarge = button('放大', () => openZoom(zoomView, enlarge, { mode: role }));
          enlarge.className = 'pane-trigger';
          enlarge.setAttribute('aria-label', '放大' + title);
          stage.append(enlarge);
        }
        if (visual) {
          stage.append(visual);
          if (row.focus && focus) {
            const [x, y, w, h] = row.focus;
            const size = () => {
              if (!stage.contains(visual)) return;
              const width = visual instanceof HTMLImageElement ? visual.naturalWidth : visual.videoWidth;
              const height = visual instanceof HTMLImageElement ? visual.naturalHeight : visual.videoHeight;
              if (x + w > width || y + h > height) {
                el('feedback').textContent = '局部范围超出画面，已显示全图。';
                return;
              }
              stage.style.aspectRatio = w + '/' + h;
              stage.classList.add('cropped');
              visual.style.width = (width / w) * 100 + '%';
              visual.style.left = (-x / w) * 100 + '%';
              visual.style.top = (-y / h) * 100 + '%';
            };
            if (visual instanceof HTMLVideoElement) visual.onloadedmetadata = size;
            else if (visual.complete) size();
            else visual.onload = size;
          } else {
            visual.removeAttribute('style');
            if (visual instanceof HTMLImageElement) visual.onload = null;
          }
          hasVisual = true;
        } else if (media.prototype) stage.append(button('打开交互原型', () => tryPrototype(media.prototype!, title)));
        figure.append(caption, stage);
        views.append(figure);
      }
      if (hasVisual && row.focus)
        actions.append(
          button(focus ? '查看全图' : '聚焦细节', () => {
            focus = !focus;
            render();
          }),
        );
      if (selected.some(([, m]) => m.video && m.image))
        actions.append(
          button(film ? '查看截图' : '查看动效', () => {
            film = !film;
            render();
          }),
        );
      playback(videos);
    }
    modes.replaceChildren();
    if (multiple) {
      for (const role of ['compare', ...all.keys()]) {
        const b = button(role === 'compare' ? '并排' : labels[role], () => {
          mode = role;
          render();
        });
        choices.set(role, b);
        modes.append(b);
      }
    }
    render();
  }
  const step = (d: number) => {
    if (items[index + d]) location.hash = items[index + d].id;
  };
  el('prev').onclick = () => step(-1);
  el('next').onclick = () => step(1);
  window.addEventListener('keydown', e => {
    if (
      document.querySelector('dialog[open]') ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.target instanceof HTMLInputElement
    )
      return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  window.addEventListener('hashchange', show);
  show();
}
