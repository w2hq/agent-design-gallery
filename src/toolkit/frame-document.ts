import { escape } from './html.ts';

interface DocumentFrame {
  name: string;
  width?: number;
  height?: number;
  kitResources?: string;
  html: string;
}

export function frameDocument(frame: DocumentFrame, theme: string, css: string) {
  return `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style>${frame.kitResources ?? ''}</head><body><div data-adg-frame="${escape(frame.name)}" style="${frame.width ? `width:${frame.width}px;` : 'width:max-content;'}${frame.height ? `height:${frame.height}px;` : ''}">${frame.html}</div></body></html>`;
}
