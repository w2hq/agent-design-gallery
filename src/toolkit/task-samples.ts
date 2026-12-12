import type { TaskItem, Rect as Focus } from './task-contract.ts';
export type SampleVideo = { role: string; video: string; focus?: Focus };

// Both functions run in an offline, blank page. Only validated image and video data enter the page.
export async function cropImage({ image, focus }: { image: string; focus: Focus }) {
  const [x, y, width, height] = focus;
  if (width * height > 32_000_000) return;
  const img = new Image();
  img.src = image;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(img, x, y, width, height, 0, 0, width, height);
  const png = canvas.toDataURL();
  if (png.startsWith('data:image/png;base64,')) return png;
}

export async function sampleVideos({
  videos,
  markers,
  labels: captions,
  points: marks,
  selected,
}: Pick<TaskItem, 'markers' | 'labels'> & {
  videos: SampleVideo[];
  points: NonNullable<TaskItem['markers']>;
  selected?: number;
}) {
  const warnings: string[] = [];
  const rows = [];
  const labels: Record<string, string> = {
    before: '改动前',
    approved: '已选设计',
    proposal: '设计方案',
    implemented: '实际实现',
    ...captions,
  };
  function wait(video: HTMLVideoElement, event: string) {
    return new Promise<void>((resolve, reject) => {
      const fail = () => finish(false);
      const done = () => finish(true);
      const timer = setTimeout(fail, 5000);
      function finish(ok: boolean) {
        clearTimeout(timer);
        video.removeEventListener('error', fail);
        video.removeEventListener(event, done);
        if (ok) resolve();
        else reject(new Error('Video decode failed'));
      }
      video.addEventListener('error', fail);
      video.addEventListener(event, done);
    });
  }
  for (const { role, video: src, focus } of videos) {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    try {
      video.src = src;
      await wait(video, 'loadeddata');
      if (video.duration === Infinity) {
        video.currentTime = 1e9;
        await wait(video, 'seeked');
      }
      const duration = video.duration * 1000;
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('Unknown duration');
      const [x, y, w, h] = focus ?? [0, 0, video.videoWidth, video.videoHeight];
      if (x + w > video.videoWidth || y + h > video.videoHeight) {
        warnings.push(role + ': focus extends beyond the recording.');
        continue;
      }
      rows.push({ role, video, duration, x, y, w, h });
    } catch {
      warnings.push(role + ': Chromium could not decode the recording or determine its duration.');
    }
  }
  if (!rows.length) return { warnings };
  const end = Math.max(0, Math.ceil(Math.min(...rows.map(row => row.duration))) - 1);
  const source = selected !== undefined ? 'link' : markers?.length ? 'markers' : marks.length ? 'capture' : 'interval';
  const limit = 12;
  let timesMs: number[];
  if (selected !== undefined) {
    const last = Math.ceil(Math.max(...rows.map(row => row.duration)));
    timesMs = [-160, -60, 0, 60, 160]
      .map(delta => selected + delta)
      .filter(time => time === selected || (time >= 0 && time < last));
  } else if (markers?.length) timesMs = markers.map(m => m.atMs);
  else if (marks.length) {
    // Preserve the action timestamps before fitting the press and release between them.
    timesMs = [...new Set([0, ...marks.map(m => m.atMs), end])];
    for (const offset of [80, 160, 240, 320]) {
      for (const mark of marks) {
        if (timesMs.length >= limit) break;
        const time = mark.atMs + offset;
        if (time < end && timesMs.every(t => Math.abs(t - time) >= 25)) timesMs.push(time);
      }
    }
    timesMs.sort((a, b) => a - b);
  } else timesMs = Array.from({ length: limit }, (_, i) => Math.round((i * end) / (limit - 1)));
  timesMs = [...new Set(timesMs)];
  if (timesMs.length > limit) {
    warnings.push('Showing ' + limit + ' of ' + timesMs.length + ' sample times.');
    timesMs = Array.from({ length: limit }, (_, i) => timesMs[Math.round((i * (timesMs.length - 1)) / (limit - 1))]);
  }
  const columns = Math.ceil(timesMs.length / Math.ceil(timesMs.length / 5));
  const width = Math.min(400, Math.floor(1600 / columns)),
    gap = 12,
    left = 104,
    header = 46;
  const height = Math.min(350, Math.max(70, ...rows.map(row => Math.round((width * row.h) / row.w))));
  const band = header + rows.length * (height + gap);
  const canvas = document.createElement('canvas');
  canvas.width = left + columns * (width + gap);
  canvas.height = Math.ceil(timesMs.length / columns) * band;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#f2f4f7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  let frames = 0;
  const chosen: Record<string, string> = {};
  for (const [i, atMs] of timesMs.entries()) {
    const leftX = left + (i % columns) * (width + gap);
    const top = Math.floor(i / columns) * band;
    const mark = marks.find(m => m.atMs === atMs);
    const label = atMs === selected ? '链接位置' : (markers?.find(m => m.atMs === atMs)?.label ?? mark?.label);
    ctx.fillStyle = '#1b293c';
    ctx.font = '600 18px system-ui';
    ctx.fillText(atMs + ' ms' + (label ? ' · ' + label.slice(0, 32) : ''), leftX + width / 2, top + header / 2, width);
    for (const [j, row] of rows.entries()) {
      const { role, video, duration, x, y, w, h } = row;
      const topY = top + header + j * (height + gap);
      ctx.fillStyle = '#35435b';
      ctx.font = '500 16px system-ui';
      if (i % columns === 0) ctx.fillText(labels[role], left / 2, topY + height / 2, left - 12);
      if (atMs > duration + 1) {
        ctx.fillText('超出录屏时长', leftX + width / 2, topY + height / 2);
        warnings.push(role + ': ' + atMs + ' ms is outside the recording.');
        continue;
      }
      try {
        const time = Math.min(atMs / 1000, video.duration);
        if (video.currentTime !== time) {
          video.currentTime = time;
          await wait(video, 'seeked');
        }
        if (video.readyState < 2 || video.error) throw new Error('Frame unavailable');
        if (atMs === selected && w * h <= 32_000_000) {
          const still = document.createElement('canvas');
          still.width = w;
          still.height = h;
          still.getContext('2d')!.drawImage(video, x, y, w, h, 0, 0, w, h);
          const png = still.toDataURL();
          if (png.startsWith('data:image/png;base64,')) chosen[role] = png;
        }
        const scale = Math.min(width / w, height / h);
        const dw = Math.round(w * scale),
          dh = Math.round(h * scale);
        ctx.drawImage(
          video,
          x,
          y,
          w,
          h,
          leftX + Math.round((width - dw) / 2),
          topY + Math.round((height - dh) / 2),
          dw,
          dh,
        );
        frames++;
      } catch {
        ctx.fillText('无法解码', leftX + width / 2, topY + height / 2);
        warnings.push(role + ': unable to decode ' + atMs + ' ms.');
      }
    }
  }
  return { warnings, source, timesMs, frames: chosen, png: frames ? canvas.toDataURL() : undefined };
}
