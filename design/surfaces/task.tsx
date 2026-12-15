import { Frame } from 'adg';
import { desktop } from '../fixtures/display.ts';
import { TaskHeader, ReviewRail, ReviewDesk } from '../modules/task-stage.tsx';

export default () => (
  <Frame
    {...desktop}
    name="review"
    title="并排评审"
    fixture="review.task"
    samples={[{ name: 'split', title: '滑动对照', fixture: 'review.task-split', state: 'mode=split' }]}
  >
    <div class="size-full text-body leading-[1.55] bg-canvas">
      <TaskHeader />
      <div class="grid grid-cols-[259px_1fr] h-[832px]">
        <ReviewRail />
        <ReviewDesk />
      </div>
    </div>
  </Frame>
);
