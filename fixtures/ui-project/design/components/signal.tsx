import { Frame } from 'adg';

export function Signal({ label = 'Wind speed steady', settled = false }) {
  return <div class="flex items-center gap-3 rounded-panel border border-border bg-surface p-4 text-text">
    <span class={settled ? 'h-4 w-4 rounded-full bg-accent' : 'h-4 w-4 rounded-full bg-text-tertiary'} />
    <span>{label}</span>
  </div>;
}

export default () => [
  <Frame name="quiet"><Signal /></Frame>,
  <Frame name="received"><Signal label="Observation received" settled /></Frame>,
];
