import { Frame } from 'adg';
import { desktop, type } from '../fixtures/display.ts';
import { boards, ProjectStrip, LayerBar, Tools, ZoomBar, SignalBoard, SidePanels } from '../modules/workspace.tsx';

export default () => (
  <Frame {...desktop} title="画布与章节" name="board" fixture="viewer.board">
    <main
      class={
        'relative size-full overflow-hidden bg-[radial-gradient(var(--dot)_1px,transparent_1px)] bg-size-[20px_20px] ' +
        type
      }
    >
      <div class="absolute left-5 top-[230px] w-[1682px] origin-top-left scale-[0.83] in-[:has([data-adg-state='zoom=detail']:not([hidden]))]:scale-100">
        <SignalBoard />
      </div>
      <div class="absolute flex items-center justify-between inset-x-3 top-3">
        <ProjectStrip />
        <div class="absolute left-1/2 -translate-x-1/2">
          {boards.map(([layer], i) => (
            <div data-adg-state={'layer=' + layer} hidden={!!i}>
              <LayerBar active={layer} />
            </div>
          ))}
        </div>
        <Tools />
      </div>
      <div class="absolute left-1/2 -translate-x-1/2 bottom-4">
        <ZoomBar />
      </div>
      <SidePanels />
    </main>
  </Frame>
);
