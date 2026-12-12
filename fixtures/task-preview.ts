import { utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/toolkit/config.ts';
import { taskReview } from '../src/toolkit/task-review.ts';
import { startComponentPreview } from './component-scenes.ts';

// The sample uses the viewer's actual project row and comment editor.
export async function prepareTaskReview(project: string, theme: string) {
  const server = await startComponentPreview();
  const capture = (component: string, actions: unknown[] = []) => ({
    capture: {
      url: server.url + '?id=component.' + component,
      viewport: '480x240',
      actions,
      ready: { selector: '#preview[data-ready=true]' },
    },
  });
  try {
    const input = path.join(project, 'review-sample.json');
    await writeFile(
      input,
      JSON.stringify({
        title: '项目导航与评论',
        summary: 'Atlas · 交互评审',
        items: [
          {
            id: 'selection',
            title: '项目选中状态',
            group: '导航',
            note: '对照选中前后的图标、背景和数量标注。',
            before: capture('row-default'),
            implemented: capture('row-selected'),
          },
          {
            id: 'reply',
            title: '编辑回复',
            group: '画板评论',
            note: '输入文字后可以发送回复。',
            implemented: capture('editor-empty', [
              { fill: { selector: 'textarea', value: 'Please review the selected state.' } },
            ]),
          },
          { id: 'send', title: '弱网下发送', group: '画板评论', gap: '此样例仅展示本地界面，未连接评论服务。' },
        ],
      }),
    );
    const { data } = await taskReview(await loadConfig(project), input, { theme });
    const at = new Date('2026-12-06T23:51:00Z');
    await utimes(data.path, at, at);
    return data.path;
  } finally {
    await server.close();
  }
}
