import { Frame, Icon } from 'adg';
import { Mark, Tool } from '../components/controls.tsx';
import { projects, instances, hubVersion } from '../fixtures/projects.ts';
import { card } from '../fixtures/display.ts';
type Layout = { phone?: boolean; filter?: string };
const cols = 'grid grid-cols-[451px_250px_175px_130px] gap-[18px] items-center';
const meta = 'text-meta text-text-secondary';
const title = 'flex items-center gap-2 text-section font-[610]';
const code = 'font-mono bg-surface-section px-[5px] py-0.5 rounded-keycap text-caption leading-[15px]';

export function ProjectSearch({ phone, filter }: Layout) {
  const search = filter === 'empty' ? 'Missing project' : filter === 'atlas' ? 'Atlas' : '';
  return (
    <div
      class={
        'flex items-center gap-[9px] h-[34px] pl-[11px] pr-[7px] rounded-field outline outline-hairline shadow-lift bg-surface text-text-secondary ' +
        (phone ? 'flex-1' : 'w-[334px]')
      }
    >
      <Icon name="search" size={16} />
      <input
        type="search"
        aria-label="Find project or instance"
        readonly
        data-adg-set={filter === 'all' ? 'filter=atlas' : 'filter=empty'}
        value={search}
        placeholder="Find project or instance…"
        class="flex-1 min-w-0"
      />
      {search ? (
        <button data-adg-set="filter=" aria-label="Clear search">
          <Icon name="x" size={14} />
        </button>
      ) : (
        !phone && <kbd class="text-caption font-ui bg-surface-section rounded-keycap font-medium px-1.5">⌘F</kbd>
      )}
    </div>
  );
}
export function HubBar({ phone }: Layout) {
  return (
    <header class={'flex items-center border-b border-hairline ' + (phone ? 'h-[66px] gap-2' : 'h-[76px] gap-3.5')}>
      <h1 class="flex items-center mr-auto gap-2 -ml-1 text-[17px] font-[635] tracking-[-0.017em]">
        <Mark size={32} />
        {!phone && 'Agent Design Gallery'}
      </h1>
      {['all', 'atlas', 'empty'].map(filter => (
        <div class="contents" hidden={filter !== 'all'} data-adg-state={'filter=' + filter}>
          <ProjectSearch phone={phone} filter={filter} />
        </div>
      ))}
      <button
        class={'flex items-center justify-center gap-1.5 text-text-secondary ' + (phone ? 'w-[46px]' : 'w-[52px]')}
        aria-label="Theme"
      >
        <Icon name="monitor" size={16} />
        <Icon name="chevron-down" size={12} />
      </button>
    </header>
  );
}
function Heading({ name, count, phone }: { name: string; count: number; phone?: boolean }) {
  return (
    <div class={'flex gap-[9px] items-center ' + (phone ? 'h-[30px] mb-2.5 text-[18px]' : 'h-8 mb-3 text-[19px]')}>
      <h2 class="tracking-[-0.018em] font-[625] leading-[1.3]">{name}</h2>
      {count > 0 && <span class="text-section tabular-nums text-text-secondary">{count}</span>}
      {name === 'Projects' && (
        <button
          class={
            'ml-auto flex items-center px-3 h-[30px] gap-2 font-[530] rounded-field bg-surface shadow-lift outline outline-hairline ' +
            meta
          }
          data-adg-set="filter="
        >
          <Icon name="refresh-cw" size={14} />
          Rescan
        </button>
      )}
    </div>
  );
}
export function ProjectRow({ index, phone }: Layout & { index: number }) {
  const { name, branch, sha, date, count, tone } = projects[index];
  const warning = index === 2;
  const change = (
    <span
      class={
        'flex items-center gap-[7px] text-text-secondary font-normal ' +
        (phone ? 'ml-auto text-caption' : 'text-meta tabular-nums')
      }
    >
      {!index && <i class="size-1.5 rounded-pill bg-coral" />}
      <span>{date}</span>
    </span>
  );
  const git = (
    <div class={'flex items-center text-text-secondary ' + (phone ? 'gap-[5px] text-caption' : 'gap-1.5 text-meta')}>
      <Icon name="git-branch" size={phone ? 13 : 14} />
      <span>{branch}</span>
      <code class={code}>{sha}</code>
    </div>
  );
  return (
    <div class={phone ? 'p-3.5' : 'px-5 py-[15px]'}>
      <div class={phone ? '' : ' ' + cols}>
        <div class={'flex items-center ' + (phone ? 'gap-[11px]' : 'gap-3.5')}>
          <div
            aria-hidden="true"
            class={
              'relative flex items-end justify-center mt-[3px] rounded-artboard text-on-accent font-[710] text-meta ' +
              tone +
              (phone ? ' w-[34px] h-[26px]' : ' w-[38px] h-7')
            }
          >
            <i class={'absolute -top-[3px] left-0 w-1/2 h-[6px] rounded-t-keycap ' + tone} />
            <span class="grid place-items-center w-full h-[80%] border-t-2 border-surface">{name[0]}</span>
          </div>
          <div class="flex-1 grid gap-0.5">
            <div class={title}>
              <button disabled={warning} data-adg-to={index ? 'surfaces/report#changes' : 'surfaces/workspace#board'}>
                {name}
              </button>
              {!warning && <Icon name="arrow-up-right" size={12} />} {phone && change}
            </div>
            <div class={meta}>/workspace/projects/{name.toLowerCase()}/design</div>
          </div>
        </div>
        {phone ? (
          <div class="pl-[45px] mt-2 flex justify-between items-center text-caption text-text-secondary">
            {git}
            <span>{count}</span>
          </div>
        ) : (
          <>
            {git}
            <div class={meta}>{count}</div>
            <div class="flex">{change}</div>
          </>
        )}
      </div>
      {warning && (
        <div
          class={
            'flex gap-x-[7px] items-center text-meta ' +
            (phone ? 'ml-[45px] flex-wrap mt-[5px] gap-y-1' : 'ml-[52px] mt-[7px]')
          }
        >
          <Icon name="circle-alert" class="text-danger" size={14} />
          <span class="text-danger">Version incompatible</span>
          <span class="text-text-secondary">Requires ADG ≥99.0.0 · hub {hubVersion}</span>
        </div>
      )}
    </div>
  );
}
export function ProjectList({ phone, filter = 'all' }: Layout) {
  const count = filter === 'all' ? 3 : filter === 'atlas' ? 1 : 0;
  return (
    <section>
      <Heading name="Projects" phone={phone} count={count} />
      {count ? (
        <div class={card + ' overflow-hidden'}>
          {!phone && (
            <div
              class={
                cols +
                ' h-[39px] px-5 bg-surface-section border-b border-hairline text-meta font-[520] text-text-secondary'
              }
            >
              {['Name', 'Branch', 'Designs', 'Last change'].map(n => (
                <span>{n}</span>
              ))}
            </div>
          )}
          {projects.slice(0, count).map((project, index) => (
            <div class="relative" key={project.name}>
              {index > 0 && <div class="absolute inset-x-5 h-px bg-hairline" />}
              <ProjectRow index={index} phone={phone} />
            </div>
          ))}
        </div>
      ) : (
        <div class={card + ' text-center pt-[122px] h-[223px]'}>
          <h3 class="font-[610] text-title">No matches</h3>
          <p class="mt-[5px] text-text-secondary">Nothing matched “Missing project”.</p>
        </div>
      )}
    </section>
  );
}
export function Instances({ phone, filter }: Layout) {
  const list = instances.slice(0, filter === 'atlas' ? 1 : 2);
  return (
    <section class={phone ? 'mt-[26px]' : 'mt-[30px]'}>
      <Heading name="Live instances" phone={phone} count={list.length} />
      <div class={card}>
        {list.map(({ name, branch, port }, i) => (
          <div class={'relative ' + (phone ? 'px-3.5 py-3.5' : 'px-5 py-[15px] flex items-center justify-between')}>
            {i > 0 && <div class="absolute top-0 inset-x-5 h-px bg-hairline" />}
            <div class={phone ? '' : 'w-[788px]'}>
              <div class={title}>
                <Icon name="radio" size={18} class={i ? 'text-text-tertiary' : 'text-iris'} />
                <button disabled={!!i} data-adg-to="surfaces/task#review">
                  {name}
                </button>
                {!i && <Icon name="arrow-up-right" size={12} />}
              </div>
              <div
                class={
                  'pl-[26px] mt-1 flex items-center gap-x-[7px] gap-y-1 flex-wrap text-text-secondary ' +
                  (phone ? 'ml-auto text-caption' : 'text-meta tabular-nums')
                }
              >
                <Icon name="git-branch" size={13} />
                <span>{branch}</span>
                <code class={code}>{port}</code>
                <span>/workspace/projects/{name.split('.')[0]}/design</span>
              </div>
            </div>
            <span class={phone ? 'block pl-[26px] text-caption text-text-secondary mt-1' : meta}>
              Started Dec 31, 2025
            </span>
            <div class={phone ? (i ? 'ml-[47px] mt-1.5' : 'absolute top-3 right-3') : 'w-[152px] flex justify-end'}>
              {i ? (
                <span class="text-meta text-danger">Proxy unavailable</span>
              ) : (
                <Tool label="Close instance" icon="x" />
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
export default () => (
  <Frame
    width={1100}
    name="project"
    variants={projects.map(({ name }, index) => ({
      name: index ? name.toLowerCase() : 'project',
      title: ['开发分支', '主分支', '版本不兼容'][index],
      children: (
        <div class="text-body leading-normal bg-surface w-full">
          <ProjectRow index={index} />
        </div>
      ),
    }))}
  />
);
