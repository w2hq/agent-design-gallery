import { Frame } from 'adg';
import { desktop } from '../fixtures/display.ts';
import { ReportHeader, AddedFrames, Changes } from '../modules/changes.tsx';

export default () => (
  <Frame name="changes" title="变更报告" {...desktop} fixture="review.report">
    <div class="size-full text-body leading-normal bg-surface-section">
      <ReportHeader />
      <main class="px-[47px] pt-[35px] grid gap-8">
        <div data-adg-state="group=all">
          <AddedFrames />
        </div>
        <div data-adg-state="group=grouped" hidden class="font-mono text-meta text-text-secondary">
          Components / Button · Toolbar
        </div>
        <Changes />
      </main>
    </div>
  </Frame>
);
