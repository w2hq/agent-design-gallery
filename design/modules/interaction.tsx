import { Frame } from 'adg';
import { NavigationRow, ReplyEditor, CloseButton } from '../components/controls.tsx';
import { card, type } from '../fixtures/display.ts';

export function ProjectPicker() {
  return (
    <div class="grid gap-1">
      {['default', 'selected'].map(state => (
        <div data-adg-state={'row=' + state} hidden={state === 'selected'}>
          <NavigationRow state={state} change={state === 'selected' ? 'row=' : 'row=selected'} />
        </div>
      ))}
      <NavigationRow label="Preview" count={1} state="disabled" />
    </div>
  );
}
export function Thread() {
  return (
    <div class="grid gap-3">
      <div class="flex justify-between items-center">
        <strong>Observations</strong>
        <CloseButton change="thread=closed" />
      </div>
      <p>Check the reading order of the observation details.</p>
      <div data-adg-state="draft=empty" hidden>
        <ReplyEditor />
      </div>
      <div data-adg-state="draft=filled">
        <ReplyEditor filled change="draft=sent" />
      </div>
      <div data-adg-state="draft=sent" hidden>
        <p class="mb-3 text-iris">Please review this interaction.</p>
        <ReplyEditor />
      </div>
    </div>
  );
}

export default () => (
  <Frame name="thread" title="批注与回复" subjects="Thread" width={320}>
    <div class={'w-full p-4 ' + type + ' ' + card}>
      <Thread />
    </div>
  </Frame>
);
