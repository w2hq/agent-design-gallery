import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { Task } from './task-review.ts';
import { controlStyles, escape, exportStatus, pngButtons, reviewScript, zoomDialog } from './review-controls.ts';
import { mountTask } from './task-view.ts';
import { taskStyles } from './task-styles.ts';

export const taskPayloadTag = '<script type="application/json" id="adg-task-v1">';
const hash = (source: string) => "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";

// A data: frame inherits the parent policy. Permit only the scripts bundled with each
// explicitly supplied prototype. The sandbox never grants the frame the Hub origin.
function scripts(task: Task, runtime: string) {
  const hashes = new Set([hash(runtime)]);
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ('tagName' in node && node.tagName === 'script') {
      for (const child of node.childNodes) if ('value' in child) hashes.add(hash(child.value));
    } else if ('childNodes' in node) node.childNodes.forEach(visit);
  }
  for (const item of task.items)
    for (const side of Object.values(item.sides)) {
      if (side.prototype) visit(parse(Buffer.from(side.prototype.split(',')[1], 'base64').toString()));
    }
  return [...hashes].join(' ');
}

export async function taskReport(task: Task, theme: string) {
  const tokens = await readFile(new URL('../../public/tokens.css', import.meta.url), 'utf8');
  const mark = await readFile(new URL('../../public/favicon.svg', import.meta.url), 'base64');
  const script = reviewScript(mountTask);
  let previousGroup: string | undefined;
  const nav = task.items
    .map((item, index) => {
      const group = item.group ?? '本次评审';
      const heading = previousGroup === group ? '' : '<h2>' + escape(group) + '</h2>';
      previousGroup = group;
      return (
        heading +
        '<a href="#' +
        item.id +
        '"><span>' +
        String(index + 1).padStart(2, '0') +
        '</span>' +
        escape(item.title) +
        (item.attention?.length ? '<small>待补</small>' : '') +
        '</a>'
      );
    })
    .join('');
  const payload = JSON.stringify(task).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="zh-CN" data-theme="${theme}"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scripts(task, script)}; img-src data:; media-src data:; frame-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${escape(task.title)} · ADG</title>
  <style>${tokens}${controlStyles}${taskStyles}</style></head>
  <body><header class="bar"><img width="27" height="27" alt="ADG" src="data:image/svg+xml;base64,${mark}">
  <h1>${escape(task.title)}</h1>
  <div class="pager"><button id="prev" aria-label="上一项">←</button><output id="count" aria-label="评审进度"></output><button id="next" aria-label="下一项">→</button></div></header>
  <div class="workspace"><nav aria-label="本次评审">${nav}</nav>
  <main><p id="summary">${escape(task.summary)}</p>
  <div class="headline"><h2 id="subject" aria-live="polite"></h2><div id="modes"></div></div>
  <p id="note"></p><p id="gap"></p>
  <section id="views" aria-labelledby="subject"></section>
  <footer><div id="actions"></div><div id="player" hidden>
    <button id="play">播放</button><input id="progress" type="range" aria-label="播放进度" min="0" max="1" step="0.001" value="0">
    <span id="time"></span><button id="rate" aria-label="切换回放速度">1×</button><button id="replay">重播</button>
  </div></footer><p id="feedback" role="status"></p>
  </main></div>
  <template id="png-actions">${pngButtons()}</template>
  ${exportStatus}${zoomDialog(theme, false)}
  <dialog id="experience" aria-labelledby="experience-name"><div><strong id="experience-name"></strong><button id="reset">重新开始</button><button id="close">返回评审</button></div></dialog>
  ${taskPayloadTag}${payload}</script><script>${script}</script></body></html>`;
}
