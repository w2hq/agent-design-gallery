import type { TaskItem } from './task-contract.ts';

export type PlaybackState = { time: number; rate: number; playing: boolean };

export function taskPlayback(
  videos: HTMLVideoElement[],
  markers: NonNullable<TaskItem['markers']>,
  state: PlaybackState,
  feedback: (message: string) => void,
  updateLens: () => void,
) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const player = el('player'),
    play = el<HTMLButtonElement>('play'),
    seek = el<HTMLInputElement>('progress');
  const current = el('time'),
    total = el('duration'),
    speed = el('rate'),
    marks = el('marks');
  const length = () => Math.max(0, ...videos.map(v => (Number.isFinite(v.duration) ? v.duration : 0)));
  const now = () => Math.max(0, ...videos.map(v => v.currentTime));
  const seconds = (time: number) => time.toFixed(2) + ' s';
  const events = new AbortController();
  let ready = false,
    active = false;
  const buttons = new Map<HTMLButtonElement, number>();
  const setPlay = (playing: boolean) => {
    play.querySelector('use')!.setAttribute('href', playing ? '#i-Pause' : '#i-Play');
    play.setAttribute('aria-label', playing ? '暂停' : '播放');
    player.classList.toggle('playing', playing);
    active = playing;
  };
  function progress(time = now()) {
    const value = length() ? time / length() : 0;
    current.textContent = seconds(time);
    seek.value = String(value);
    seek.setAttribute('aria-valuetext', seconds(time));
    seek.style.setProperty('--played', value * 100 + '%');
    for (const [b, ms] of buttons) {
      const pressed = String(Math.abs(ms - time * 1000) < 19);
      if (b.getAttribute('aria-pressed') !== pressed) {
        b.setAttribute('aria-pressed', pressed);
        if (pressed === 'true' && !active && marks.scrollWidth > marks.clientWidth)
          marks.scrollLeft +=
            b.getBoundingClientRect().left -
            marks.getBoundingClientRect().left +
            (b.offsetWidth - marks.clientWidth) / 2;
      }
    }
  }
  function pause() {
    setPlay(false);
    videos.forEach(v => v.pause());
    state.playing = false;
  }
  const fail = () => {
    if (events.signal.aborted) return;
    pause();
    feedback('无法播放录屏，请检查文件或浏览器支持的格式。');
  };
  function startVideo(v: HTMLVideoElement) {
    if (v.currentTime < v.duration)
      void v.play().catch(error => {
        if (error.name !== 'AbortError' || (v.paused && active)) fail();
      });
  }
  function jump(t: number) {
    const time = Math.min(length(), Math.max(t, 0));
    if (time >= length()) pause();
    for (const v of videos) {
      v.currentTime = Math.min(time, v.duration);
      if (active && v.paused) startVideo(v);
    }
    progress(time);
  }
  function start() {
    if (!ready) return;
    if (now() >= length() - 0.001) jump(0);
    setPlay(true);
    videos.forEach(startVideo);
  }
  const toggle = () => (active ? pause() : start());
  const step = (direction: number) => {
    if (!ready) return;
    pause();
    jump(now() + direction / 30);
  };
  function changeRate(rate: number) {
    state.rate = rate;
    speed.textContent = rate + '×';
    videos.forEach(v => (v.playbackRate = rate));
  }
  function loaded() {
    if (ready || videos.some(v => v.readyState < 1 || !Number.isFinite(v.duration))) return;
    ready = true;
    const master = videos.find(v => v.duration === length())!;
    if (master.requestVideoFrameCallback) {
      const frame = () => {
        if (events.signal.aborted) return;
        progress();
        updateLens();
        master.requestVideoFrameCallback(frame);
      };
      master.requestVideoFrameCallback(frame);
    }
    total.textContent = seconds(length());
    seek.disabled = play.disabled = false;
    for (const { atMs, label } of markers) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = seconds(atMs / 1000);
      button.disabled = atMs > length() * 1000 + 1;
      button.onclick = () => {
        pause();
        jump(atMs / 1000);
      };
      marks.append(button);
      buttons.set(button, atMs);
    }
    jump(state.time);
    if (state.playing) start();
  }
  const on = (target: EventTarget, name: string, callback: () => void) =>
    target.addEventListener(name, callback, { signal: events.signal });
  player.hidden = !videos.length;
  marks.replaceChildren();
  setPlay(false);
  current.textContent = seconds(0);
  total.textContent = '—';
  seek.disabled = play.disabled = true;
  if (videos.length) {
    on(play, 'click', toggle);
    on(el('back'), 'click', () => step(-1));
    on(el('forward'), 'click', () => step(1));
    on(speed, 'click', () => changeRate(state.rate === 1 ? 0.5 : 1));
    on(el('replay'), 'click', () => {
      if (ready) {
        jump(0);
        start();
      }
    });
    on(seek, 'input', () => {
      pause();
      jump(Number(seek.value) * length());
    });
    changeRate(state.rate);
    for (const video of videos) {
      on(video, 'loadedmetadata', loaded);
      on(video, 'durationchange', loaded);
      on(video, 'error', fail);
      on(video, 'seeked', updateLens);
      on(video, 'click', toggle);
      on(video, 'timeupdate', () => {
        if (!ready) return;
        if (active && video.duration === length()) {
          // Let the longer take finish. Correct buffering drift without retiming either clip.
          for (const v of videos)
            if (v !== video && !v.seeking && Math.abs(v.currentTime - video.currentTime) > 0.085 && !v.ended)
              v.currentTime = Math.min(v.duration, video.currentTime);
        }
        progress();
      });
      on(video, 'ended', () => {
        if (videos.every(v => v.ended || v.currentTime >= v.duration)) {
          if (active && document.documentElement.dataset.loop === 'true') {
            jump(0);
            start();
          } else {
            pause();
            progress(length());
          }
        }
      });
    }
    if (videos.some(v => v.error)) fail();
    else loaded();
  }
  return {
    pause,
    toggle,
    step,
    now,
    playing: () => active,
    close() {
      events.abort();
      if (ready) {
        state.time = now();
        state.playing = active;
      }
      for (const v of videos) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    },
  };
}
