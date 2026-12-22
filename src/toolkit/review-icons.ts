import { icons } from 'lucide';
import { escape } from './review-controls.ts';
const symbols = [
  'Scaling',
  'PanelLeft',
  'Settings2',
  'ChevronDown',
  'PenTool',
  'Rows2',
  'List',
  'History',
  'Monitor',
  'Link2',
  'Share',
  'Clock3',
  'Copy',
  'Eye',
  'Link2Off',
  'LockKeyhole',
  'Plus',
  'ShieldCheck',
  'Undo2',
  'ExternalLink',
  'Download',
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
export function sprite() {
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
export function glyph(name: SymbolName) {
  return `<svg class="glyph" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}
export function tool(id: string, name: SymbolName, label: string, title = label, attr = '') {
  return `<button id="${id}" type="button" class="tool" aria-label="${label}" title="${title}" ${attr}>${glyph(name)}</button>`;
}

export function appearances() {
  return `<div class="appearances" role="group" aria-label="评审外观">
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
    </div>`;
}
