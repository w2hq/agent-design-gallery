import { Frame, Icon } from 'adg';
import { Mark, Tool } from '../components/controls.tsx';
import { card } from '../fixtures/display.ts';

export function ReportHeader() {
  return (
    <header class="flex items-center gap-2.5 px-[47px] h-16 bg-surface border-b border-hairline">
      <Mark />
      <h1 class="text-[18px] font-[660] tracking-[-0.025em]">Atlas</h1>
      <span class="border-l border-border pl-2.5 text-text-secondary">Review</span>
      <div class="ml-auto flex items-center gap-[9px] mr-2 text-caption text-text-secondary">
        <code>b044235ac9</code>
        <span aria-hidden="true" class="text-iris text-section">
          →
        </span>
        <code>7fd2fe6517</code>
      </div>
      <div class="flex mr-[3px] bg-surface-sunken p-[3px] rounded-field text-meta text-text-secondary font-[530]">
        {['all', 'grouped'].map((value, i) => (
          <div class="flex" data-adg-state={'group=' + value} hidden={!!i}>
            {['Grouped', 'All frames'].map((title, j) => (
              <button
                class={
                  'flex w-[99px] justify-center gap-1.5 h-7 items-center rounded-row ' +
                  (i !== j ? 'bg-surface text-iris shadow-lift' : '')
                }
                data-adg-set={j ? 'group=' : 'group=grouped'}
              >
                <Icon name={j ? 'layout-grid' : 'layers'} size={14} />
                {title}
              </button>
            ))}
          </div>
        ))}
      </div>
      <Tool icon="sun" label="Appearance" />
    </header>
  );
}
function SectionTitle({ name, icon, count = 2 }: { name: string; icon: string; count?: number }) {
  return (
    <header class="flex items-center gap-[9px] mb-3">
      <Icon name={icon} class="text-iris" size={16} />
      <h2 class="tracking-[-0.025em] text-[20px] font-[640] leading-[26px]">{name}</h2>
      <span class="text-meta text-text-secondary">
        {count} {count === 1 ? 'frame' : 'frames'}
      </span>
    </header>
  );
}
export function VariantGrid() {
  return (
    <div class="grid grid-cols-2 gap-[9px]">
      {['ready', 'pending'].map(name => (
        <button class={card + ' p-[5px] text-left'} data-adg-to="surfaces/task#review">
          <strong class="block px-[5px] h-[25px] font-[620] tracking-[-0.012em]">Status {name}</strong>
          <div class="grid place-items-center h-[78px] rounded-row bg-canvas">
            <span aria-hidden="true" class="p-3 rounded-panel bg-surface text-[16px] capitalize">
              {name}
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}
export function AddedFrames() {
  return (
    <section>
      <SectionTitle name="Added" icon="plus" />
      {['open', 'closed'].map((id, i) => (
        <div data-adg-state={'variants=' + id} hidden={!!i}>
          <div class="flex items-center gap-2 h-7 mb-[5px] text-meta text-text-secondary">
            <strong class="text-section font-[590] text-text">Status</strong>2 variants
            <button
              class="ml-auto px-[3px] flex items-center gap-1.5 font-[530]"
              data-adg-set={i ? 'variants=' : 'variants=closed'}
            >
              {i ? 'Expand' : 'Collapse'}
              <Icon name={i ? 'chevron-down' : 'chevron-up'} size={13} />
            </button>
          </div>
          {!i && <VariantGrid />}
        </div>
      ))}
    </section>
  );
}
export function DiffCard({ inherited = false }: { inherited?: boolean }) {
  return (
    <article class={card + ' p-3.5'}>
      <header class="flex gap-2 px-0.5 items-center mb-[13px] h-[19px] text-meta text-text-secondary">
        <strong class="text-title tracking-[-0.012em] font-[620] text-text">
          {inherited ? 'Zoom bar' : 'Primary'}
        </strong>
        <span class="ml-[19px]">Components</span>
        <span aria-hidden="true" class="-mx-[1px]">
          /
        </span>
        <span>{inherited ? 'Toolbar' : 'Button'}</span>
        {inherited && <span class="rounded-pill bg-iris-soft text-iris text-caption px-2">Representative</span>}
      </header>
      <div class="grid grid-cols-3 gap-3">
        {['Before', 'After', 'Difference'].map((label, i) => (
          <button class="text-left" data-adg-to="surfaces/task#review">
            <div class="flex items-start px-0.5 pt-[3px] gap-2 h-[30px] font-[550] text-meta text-text-secondary">
              {label}
              {i === 2 && <small class="text-caption font-[450]">{inherited ? '8,679' : '20,798'} px changed</small>}
            </div>
            <div class={'grid place-items-center rounded-row bg-canvas ' + (inherited ? 'h-[72px]' : 'h-[74px]')}>
              <span
                aria-hidden="true"
                class={
                  'p-2 px-3 text-[16px] rounded-field ' +
                  (i === 2
                    ? 'bg-iris text-on-accent'
                    : i === 1 && !inherited
                      ? 'bg-accent text-on-accent'
                      : 'bg-surface')
                }
              >
                {inherited ? '48%' : 'Save changes'}
              </span>
            </div>
          </button>
        ))}
      </div>
    </article>
  );
}
export function Changes() {
  return (
    <div class="grid gap-8">
      <section>
        <SectionTitle name="Direct changes" icon="pencil" count={1} />
        <DiffCard />
      </section>
      <section>
        <SectionTitle name="Inherited changes" icon="layers" />
        <div class="flex gap-2.5 text-meta text-text-secondary tabular-nums px-0.5 mb-[9px]">
          <code>design/tokens.css</code>
          <span class="ml-auto">2 frames · 1 omitted</span>
        </div>
        <DiffCard inherited />
      </section>
    </div>
  );
}
export default () => (
  <Frame
    width={1346}
    variants={['direct', 'inherited'].map((name, i) => ({
      name,
      title: i ? '继承变更' : '直接变更',
      children: (
        <div class="w-full text-body leading-normal">
          <DiffCard inherited={!!i} />
        </div>
      ),
    }))}
  />
);
