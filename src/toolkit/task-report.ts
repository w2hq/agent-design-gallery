import { icons } from 'lucide';
import { taskPlayback } from './task-playback.ts';
import { taskOptions } from './task-options.ts';
import { taskLoupe } from './task-loupe.ts';
import { taskImage } from './task-image.ts';
import { taskStage } from './task-stage.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { Task } from './task-contract.ts';
import { controlStyles, escape, exportStatus, pngButtons, reviewScript, zoomDialog } from './review-controls.ts';
import { mountTask } from './task-view.ts';
import { taskStyles } from './task-styles.ts';
import { taskCatalogTag } from './task-catalog.ts';

import { recordedMarkers, taskPayloadTag } from './task-contract.ts';
const hash = (source: string) => "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";

// A data: frame inherits the parent policy. Permit only the scripts bundled with each
// explicitly supplied prototype. The sandbox never grants the frame the Hub origin.
function scripts(task: Task, runtime: string) {
  const hashes = new Set([hash(runtime)]);
  const handlers = new Set<string>();
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ('attrs' in node)
      for (const { name, value } of node.attrs) if (name.startsWith('on') && value) handlers.add(hash(value));
    if ('tagName' in node && node.tagName === 'script') {
      for (const child of node.childNodes) if ('value' in child) hashes.add(hash(child.value));
    } else if ('content' in node && node.tagName === 'template') visit(node.content);
    else if ('childNodes' in node) node.childNodes.forEach(visit);
  }
  for (const item of task.items)
    for (const side of Object.values(item.sides)) {
      if (side.prototype) visit(parse(Buffer.from(side.prototype.split(',')[1], 'base64').toString()));
    }
  return [...hashes].join(' ') + (handlers.size ? "; script-src-attr 'unsafe-hashes' " + [...handlers].join(' ') : '');
}

const symbols = [
  'ChevronLeft',
  'ChevronDown',
  'Scaling',
  'ChevronRight',
  'PanelLeft',
  'Settings2',
  'Grid2X2',
  'Link2',
  'Images',
  'Check',
  'Keyboard',
  'X',
  'Play',
  'Pause',
  'RotateCcw',
  'StepBack',
  'StepForward',
  'MousePointer2',
  'CirclePlay',
  'Image',
  'Columns2',
  'SquareSplitHorizontal',
  'Blend',
  'Focus',
  'Scan',
  'ScanSearch',
  'ZoomIn',
  'Maximize2',
  'Minimize2',
  'CircleDashed',
  'CircleAlert',
  'Pin',
  'ChevronsLeftRight',
  'Repeat',
] as const;
type SymbolName = (typeof symbols)[number];
function sprite() {
  return symbols
    .map(name => {
      const body = icons[name]
        .map(
          ([tag, attrs]) =>
            '<' +
            tag +
            ' ' +
            Object.entries(attrs)
              .map(([k, v]) => k + '="' + escape(String(v)) + '"')
              .join(' ') +
            '/>',
        )
        .join('');
      return `<symbol viewBox="0 0 24 24" id="i-${name}">${body}</symbol>`;
    })
    .join('');
}
function glyph(name: SymbolName) {
  return `<svg class="glyph" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}
function tool(id: string, name: SymbolName, label: string, title = label, attr = '') {
  return `<button id="${id}" type="button" class="tool" aria-label="${label}" title="${title}" ${attr}>${glyph(name)}</button>`;
}

function directory(task: Task) {
  let previous: string | undefined;
  return task.items
    .map((item, index) => {
      const group = item.group ?? '本次评审';
      const heading = group === previous ? '' : `<h2>${escape(group)}</h2>`;
      previous = group;
      const sides = Object.values(item.sides);
      const hasVideo = sides.some(side => side.video);
      const interactive = sides.some(side => side.prototype);
      const needs = item.attention?.length;
      const icon = item.issue
        ? 'CircleAlert'
        : needs
          ? 'CircleDashed'
          : hasVideo
            ? 'CirclePlay'
            : interactive
              ? 'MousePointer2'
              : sides.length > 1
                ? 'Columns2'
                : 'Image';
      const type = item.issue
        ? '待修复'
        : needs
          ? item.gap
            ? '待验证'
            : '需核对'
          : hasVideo
            ? sides.length > 1
              ? '动效对照'
              : '操作回放'
            : interactive
              ? '交互原型'
              : sides.length > 1
                ? '画面对照'
                : item.sides.implemented
                  ? '实际实现'
                  : '设计方案';
      return (
        heading +
        `<a href="#${item.id}" data-index="${index}" ${needs ? 'data-attention' : ''}>
      <span class="thumb" aria-hidden="true">${glyph(icon)}</span>
      <span class="entry"><strong title="${escape(item.title)}">${escape(item.title)}</strong><span>${glyph(icon)}${type}</span></span>
    </a>`
      );
    })
    .join('');
}

export async function taskReport(task: Task, theme: string, thumbnail?: string, sibling = false) {
  const tokens = await readFile(new URL('../../public/tokens.css', import.meta.url), 'utf8');
  const mark = await readFile(new URL('../../public/favicon.svg', import.meta.url), 'base64');
  const script = reviewScript(mountTask, taskStage, taskPlayback, taskOptions, taskLoupe, taskImage, recordedMarkers);
  const payload = JSON.stringify(task).replaceAll('<', '\\u003c');
  const selected = task.reference?.slice(0, 8);
  const icon = 'data:image/svg+xml;base64,' + mark;
  const attention = task.items.filter(item => item.attention?.length).length;
  return `<!doctype html><html lang="zh-CN" data-theme="${theme}" ${sibling ? 'data-linked-source' : ''}><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  ${taskCatalogTag({ ...task, thumbnail })}
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scripts(task, script)}; img-src data:; media-src data:; frame-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="referrer" content="no-referrer">
  <link rel="icon" href="${icon}"><title>${escape(task.title)} · ADG</title>
  <style>${tokens}${controlStyles}${taskStyles}</style></head>
  <body><svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>${sprite()}</defs></svg>
  <header class="bar">
    <div class="brand"><img width="30" height="30" alt="" src="${icon}"><b>ADG</b>${tool('directory', 'PanelLeft', '评审目录', '显示或隐藏目录 (B)', 'aria-controls="outline" aria-expanded="true"')}</div>
    <div class="identity"><h1><button id="brief" type="button" popovertarget="brief-content" title="查看评审摘要" aria-label="${escape(task.title)}"><span>${escape(task.title)}</span>${glyph('ChevronDown')}</button></h1><p id="summary">${escape(task.summary)}</p></div>
    <div class="pager">${tool('prev', 'ChevronLeft', '上一项', '上一项 (←)')}<output id="count" aria-label="评审进度"></output>${tool('next', 'ChevronRight', '下一项', '下一项 (→)')}</div>
    <span class="divider"></span>${tool('settings', 'Settings2', '查看设置', '查看设置', 'popovertarget="preferences" aria-controls="preferences"')}
    ${tool('copy-view', 'Images', '复制当前画面', '复制当前画面 · 按住 ⌥ / Alt 下载', 'data-png="copy"')}
    <button id="copy-link" type="button" aria-label="复制链接" title="复制当前画面链接" class="pill">${glyph('Link2')}<span>复制链接</span></button>
  </header>
  <section id="brief-content" popover aria-label="评审摘要">
    <h2>${escape(task.title)}</h2>
    <p>${escape(task.summary)}</p>
    <div>${task.items.length} 项内容${attention ? ' · ' + attention + ' 项需关注' : ''}${selected ? ' · 设计快照 ' + selected : ''}</div>
    <a class="ref original" hidden>${glyph('Pin')}查看选稿</a>
  </section>
  <section id="preferences" popover aria-label="查看设置">
    <h3>评审外观</h3>
    <div class="appearances" role="group" aria-label="评审外观">
      ${[
        ['system', '跟随系统'],
        ['light', '浅色'],
        ['dark', '深色'],
      ]
        .map(
          ([mode, label]) =>
            `<button type="button" data-appearance="${mode}"><span class="mini" aria-hidden="true"><i></i><i></i><i></i></span>${label}${glyph('Check')}</button>`,
        )
        .join('')}
    </div>
    <div class="options">
      <button type="button" id="grid" role="switch" aria-checked="true">${glyph('Grid2X2')}画布网格<span></span></button>
      <button type="button" id="scale" role="switch" aria-checked="true">${glyph('Scaling')}并排时使用相同缩放比例<span></span></button>
      <button type="button" id="loop" role="switch" aria-checked="false">${glyph('Repeat')}循环播放<span></span></button>
    </div>
  </section>
  <div class="workspace">
    <aside id="rail">
      <nav id="outline" aria-label="评审目录">
        <div class="rail-head"><b>评审目录</b>${attention ? `<button type="button" id="pending" title="跳到下一项需要关注的内容">${glyph('CircleAlert')}${attention} 需关注</button>` : ''}${tool('hide-rail', 'X', '关闭目录')}</div>
        <div id="entries">${directory(task)}</div>
        <div class="rail-foot">${selected ? `<span class="ref" title="设计快照 ${task.reference}">${glyph('Pin')}设计快照 <code>${selected}</code></span><a class="ref original" hidden>${glyph('Pin')}查看选稿 <code>${selected}</code></a>` : ''}${tool('keys', 'Keyboard', '键盘快捷键', '键盘快捷键 (?)')}</div>
      </nav>
    </aside>
    <main>
      <div class="item-head">
        <div class="item-title"><h2 id="subject" aria-live="polite"></h2><span id="media-info"></span></div>
        <div class="item-actions">
          <div id="format" class="segment" role="group" aria-label="查看内容">
            <button id="still" type="button">${glyph('Image')}截图</button>
            <button id="movie" type="button">${glyph('CirclePlay')}回放</button>
          </div>
          <div id="prototypes"></div>
        </div>
        <p id="note"></p><p id="gap"></p>
      </div>
      <div class="desk">
        <section id="views" aria-labelledby="subject"></section>
        <section id="empty" hidden>${glyph('CircleDashed')}<h3>待验证</h3><p></p></section>
      </div>
      <div class="tools">
        <div id="player" hidden>
          <div id="marks" role="group" aria-label="动作时刻"></div>
          <div class="transport">${tool('play', 'Play', '播放', '播放或暂停 (空格)')}
            ${tool('back', 'StepBack', '后退 1/30 秒', '后退 1/30 秒 (,)')}
            ${tool('forward', 'StepForward', '前进 1/30 秒', '前进 1/30 秒 (.)')}
            <span id="time">0.00</span>
            <div class="timeline"><input id="progress" type="range" aria-label="播放进度" min="0" max="1" step="0.001" value="0"></div>
            <span id="duration"></span>
            <button type="button" id="rate" aria-label="切换回放速度" title="切换回放速度">1×</button>
            ${tool('replay', 'RotateCcw', '重播')}
          </div>
        </div>
        <div class="dock">
          <div id="modes" class="segment" role="group" aria-label="对照方式"></div>
          <div id="actions"></div>${tool('loupe', 'ScanSearch', '联动放大镜', '联动放大镜 (Z)', 'aria-pressed="false"')}${tool('studio', 'Maximize2', '专注模式', '专注模式 (F)')}
        </div>
      </div>
    </main>
  </div>
  <template id="png-actions">${pngButtons(true)}</template>
  ${exportStatus}${zoomDialog(theme, false, true)}
  <p id="feedback" role="status" hidden></p>
  <dialog id="drawer" aria-label="评审目录"></dialog>
  <dialog id="experience" aria-labelledby="experience-name"><div><strong id="experience-name"></strong><div id="demos" class="segment" role="group" aria-label="切换原型"></div>${tool('demo-link', 'Link2', '复制原型链接', '复制原型链接 · 从初始状态打开')}${tool('reset', 'RotateCcw', '重新开始')}${tool('close', 'X', '返回评审')}</div><p id="demo-status" role="status" hidden></p></dialog>
  <dialog id="guide" aria-labelledby="guide-title"><div><h3 id="guide-title">键盘快捷键</h3>${tool('close-guide', 'X', '关闭快捷键')}</div>
  ${[
    ['上一项 / 下一项', '←', '→'],
    ['显示或隐藏目录', 'B'],
    ['专注模式', 'F'],
    ['联动放大镜', 'Z'],
    ['播放 / 暂停', 'Space'],
    ['后退 / 前进 1/30 秒', ',', '.'],
    ['返回评审', 'Esc'],
  ]
    .map(([text, ...keys]) => `<p>${text}${keys.map(key => `<kbd>${key}</kbd>`).join('')}</p>`)
    .join('')}
  </dialog>
  ${taskPayloadTag}${payload}</script><script>${script}</script></body></html>`;
}
