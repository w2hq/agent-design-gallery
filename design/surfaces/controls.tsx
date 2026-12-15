import { Frame } from 'adg';
import { Glyphs } from '../components/controls.tsx';
import { ProjectPicker, Thread } from '../modules/interaction.tsx';
import { card, type } from '../fixtures/display.ts';

export default () => (
  <Frame
    name="controls"
    title="导航和评论"
    kind="specimen"
    note="组合查看共享控件，逐项对照实际控件。"
    width={840}
    height={480}
  >
    <main class={'size-full flex gap-6 items-center justify-center ' + type}>
      <div class="w-80 grid gap-4">
        <section class={'p-4 ' + card}>
          <h2 class="font-semibold mb-3">Projects</h2>
          <ProjectPicker />
        </section>
        <section class={'p-4 text-text-secondary ' + card}>
          <Glyphs />
        </section>
      </div>
      <section class={'p-4 w-80 ' + card}>
        <div data-adg-state="thread=open">
          <Thread />
        </div>
        <button class="w-full p-3 text-iris" hidden data-adg-state="thread=closed" data-adg-set="thread=open">
          Open thread
        </button>
      </section>
    </main>
  </Frame>
);
