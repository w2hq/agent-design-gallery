import { Frame } from 'adg';
import { Signal } from '../components/signal';

export function Observation({ received = false }) {
  return <section class="flex w-[420px] flex-col gap-4 rounded-panel border border-border bg-surface p-6 text-text">
    <h1 class="text-title">South Bank Monitoring Station</h1>
    <p class="text-body text-text-secondary">Review observations from the South Bank monitoring station.</p>
    <Signal label={received ? 'Observation received' : 'Wind speed steady'} settled={received} />
    <button data-adg-id="receive" class="rounded-field bg-accent px-4 py-2 text-on-accent">
      {received ? 'Observation complete' : 'Receive observation'}
    </button>
  </section>;
}

export default () => [
  <Frame name="ready"><Observation /></Frame>,
  <Frame name="received"><Observation received /></Frame>,
];
