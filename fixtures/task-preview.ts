import { task } from '../design/fixtures/review.ts';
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
        ...task,
        items: [
          { ...task.items[0], before: capture('row-default'), implemented: capture('row-selected') },
          {
            ...task.items[1],
            implemented: capture('editor-empty', [
              { fill: { selector: 'textarea', value: 'Please review the selected state.' } },
            ]),
          },
          task.items[2],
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
