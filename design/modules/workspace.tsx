import { Frame, Icon } from 'adg';
import { NavigationRow, Tool, Mark, CloseButton, ReplyEditor } from '../components/controls.tsx';
import { panel, floating, type } from '../fixtures/display.ts';

const project = 'South Bank Monitoring Station';
export function ProjectStrip() {
  return (
    <div class={panel}>
      <button
        class="flex gap-[7px] items-center pl-0.5 pr-[7px] tracking-[-0.01em] font-[620]"
        data-adg-to="surfaces/projects#home"
      >
        <Mark size={26} />
        <span>{project}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      <div class="h-[18px] w-px bg-border" />
      <Tool label="Contents" icon="panel-left" change="panel=contents" />
    </div>
  );
}
const layers = [
  ['Tokens', 'palette'],
  ['Components', 'component'],
  ['Modules', 'layers'],
  ['Surfaces', 'app-window'],
  ['All designs', 'layout-grid'],
];
export function LayerBar({ active = 'Components' }: { active?: string }) {
  return (
    <nav class={panel}>
      <div class="flex gap-0.5">
        {layers.map(([name, icon]) => (
          <button
            class={
              'flex items-center h-8 px-[11px] gap-1.5 rounded-row font-[550] ' +
              (name === active ? 'bg-iris text-on-accent' : 'text-text-secondary')
            }
            data-adg-set={boards.some(([layer]) => name === layer) ? 'layer=' + name + '&panel=' : undefined}
          >
            <Icon name={icon} size={16} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <div class="h-[18px] w-px bg-border" />
      <Tool icon="list-filter" label="Filter frames" change="panel=filters" />
    </nav>
  );
}
export function Tools() {
  return (
    <div class={panel}>
      <button class="flex h-8 w-[172px] items-center gap-2 px-2 text-text-tertiary" data-adg-set="panel=contents">
        <Icon name="search" size={15} />
        <input class="min-w-0 flex-1 text-body" readonly placeholder="Find assets…" />
        <kbd class="text-caption font-ui bg-surface-section px-1">⌘F</kbd>
      </button>
      <div class="h-[18px] w-px bg-border" />
      <div class="flex gap-[3px]">
        <Tool icon="messages-square" label="Comments" change="panel=comments" />
        <Tool icon="panel-right" label="Inspector" change="panel=inspect" />
        <Tool icon="ellipsis" label="More" change="panel=filters" />
      </div>
    </div>
  );
}
export function ZoomBar() {
  return (
    <div class={panel + ' gap-[3px]'}>
      <Tool icon="arrow-left" label="Back" change="panel=&zoom=" />
      <div class="mx-[3px] h-[18px] w-px bg-border" />
      <Tool icon="minus" label="Zoom out" change="zoom=" />
      <div class="relative w-28 h-1 bg-surface-sunken rounded-pill">
        <div class="absolute w-[44%] inset-y-0 rounded-pill bg-iris" />
        <div class="absolute top-1/2 -translate-y-1/2 left-[44%] size-3 rounded-pill bg-iris" />
      </div>
      <Tool icon="plus" label="Zoom in" change="zoom=detail" />
      <button class="flex w-[76px] justify-center items-center gap-1 font-semibold" data-adg-set="zoom=">
        <span data-adg-state="zoom=fit">83%</span>
        <span hidden data-adg-state="zoom=detail">
          100%
        </span>
        <Icon name="chevron-down" size={12} />
      </button>
      <div class="mx-[3px] h-[18px] w-px bg-border" />
      <Tool icon="scan" label="Fit" change="zoom=" />
      <Tool icon="map" label="Minimap" change="panel=map" />
      <div class="mx-[3px] h-[18px] w-px bg-border" />
      <Tool icon="message-square" label="Comment" change="panel=comments" />
    </div>
  );
}
export const boards = [
  ['Components', 'Signals', 'signal', 'quiet', 'received'],
  ['Modules', 'Observations', 'observation', 'ready', 'received'],
  ['Surfaces', 'Station', 'station', 'overview'],
];
export function SignalBoard() {
  return (
    <article class="h-[548px] bg-surface shadow-lift px-20 pt-16">
      <header class="pb-14 border-b border-border">
        <p class="flex items-center gap-3 text-meta uppercase tracking-[0.11em] text-text-secondary font-semibold">
          <b class="font-mono tracking-normal bg-iris grid place-items-center text-on-accent rounded-artboard w-8 h-7">
            01
          </b>
          {boards.map(([layer], i) => (
            <span hidden={!!i} data-adg-state={'layer=' + layer}>
              {project} · {layer.toLowerCase()}
            </span>
          ))}
        </p>
        <div class="mt-4 flex items-center gap-5 text-section text-text-secondary">
          <h1 class="text-text text-[48px] leading-[56px] font-[650] tracking-[-0.035em] mr-auto">
            {boards.map(([layer, title], i) => (
              <span hidden={!!i} data-adg-state={'layer=' + layer}>
                {title}
              </span>
            ))}
          </h1>
          <span class="flex items-center gap-2">
            <Icon name="file" size={16} />1 source
          </span>
          <span class="flex items-center gap-2">
            <Icon name="layout-grid" size={16} />
            {boards.map(([layer, , , ...forms], i) => (
              <span hidden={!!i} data-adg-state={'layer=' + layer}>
                {forms.length === 1 ? '1 frame' : forms.length + ' frames'}
              </span>
            ))}
          </span>
        </div>
      </header>
      {boards.map(([layer, title, source, ...forms], index) => (
        <div class="flex gap-6 mt-12" hidden={!!index} data-adg-state={'layer=' + layer}>
          <div class="w-[313px] text-caption text-text-secondary">
            <button class="font-semibold text-text text-[22px] leading-7" data-adg-set="panel=inspect">
              {source}
            </button>
            <p class="font-mono flex gap-1 mt-5 leading-[18px]">
              <Icon name="file" size={14} />
              {layer.toLowerCase()}/{source}.tsx
            </p>
            <p class="mt-2">Dec 6, 23:50</p>
          </div>
          {forms.map((name, i) => (
            <button
              data-adg-set="panel=inspect"
              aria-label={name}
              class="text-left text-meta font-mono leading-[17px] font-[550]"
            >
              {index ? (
                <div
                  class="grid place-items-center bg-canvas rounded-card w-[356px] h-[222px] mb-3.5 font-ui text-body"
                  role="img"
                  aria-label={title + ' · ' + name}
                >
                  <div
                    class={
                      'p-5 w-80 text-left grid gap-3 rounded-panel bg-surface ' + (index === 2 ? 'scale-[0.65]' : '')
                    }
                  >
                    <b>{project}</b>
                    <p class="text-text-secondary">Review observations from the South Bank monitoring station.</p>
                    <span class="p-3 border border-border rounded-panel">
                      {i ? 'Observation received' : 'Wind speed steady'}
                    </span>
                    <span class="bg-accent text-on-accent rounded-field p-2 text-center">
                      {i ? 'Observation complete' : 'Receive observation'}
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  role="img"
                  aria-label={i ? 'Observation received' : 'Wind direction steady'}
                  class="grid place-items-center bg-canvas rounded-card w-[278px] h-[122px] mb-3.5"
                >
                  <span
                    aria-hidden="true"
                    class="font-ui font-normal bg-surface flex items-center gap-3 rounded-panel px-4 h-14 text-[16px]"
                  >
                    <i class={'size-4 rounded-pill ' + (i ? 'bg-accent' : 'bg-text-tertiary')} />
                    {i ? 'Observation received' : 'Wind direction steady'}
                  </span>
                </div>
              )}
              {name}
            </button>
          ))}
        </div>
      ))}
    </article>
  );
}
export function Comments() {
  return (
    <div class="grid gap-2.5">
      <header class="flex items-center justify-between pl-1 font-[650] text-title">
        Comments
        <CloseButton change="panel=" />
      </header>
      <div data-adg-state="thread=list">
        <div class="flex bg-surface-section p-[3px] rounded-row">
          <button class="h-7 w-1/2 rounded-row bg-surface shadow-lift font-semibold" data-adg-set="comments=">
            Open
          </button>
          <button class="w-1/2" data-adg-set="comments=resolved">
            Resolved
          </button>
        </div>
        <div class="p-2 mt-2.5 grid gap-2 leading-[1.4]">
          <h3 class="text-meta text-text-tertiary">modules / Observations</h3>
          <button class="text-left grid gap-1.5" data-adg-set="thread=reply">
            <b>
              <span data-adg-state="comments=open">#1</span>
              <span hidden data-adg-state="comments=resolved">
                #2
              </span>
              　Observations
            </b>
            <span>Check the reading order of the observation details.</span>
            <span class="text-meta text-text-secondary flex gap-2">
              Codex <span>2 minutes ago</span>
              <span class="ml-auto">1 reply</span>
            </span>
          </button>
        </div>
      </div>
      <div hidden data-adg-state="thread=reply">
        <p class="mb-3">Check the reading order of the observation details.</p>
        <div data-adg-state="draft=empty">
          <ReplyEditor />
        </div>
        <div hidden data-adg-state="draft=filled">
          <ReplyEditor filled change="draft=&thread=" />
        </div>
      </div>
    </div>
  );
}
export function Inspector() {
  return (
    <div>
      {boards.map(([layer, title, source, ...forms], i) => (
        <div class="grid gap-3" hidden={!!i} data-adg-state={'layer=' + layer}>
          <header class="flex justify-between items-center text-title font-semibold">
            {source}
            <CloseButton change="panel=" />
          </header>
          <p class="text-meta text-text-secondary">
            {layer.toLowerCase()}/{source}.tsx
          </p>
          <div class="border-y border-border py-3">
            <h3>Forms</h3>
            {forms.map((form, n) => (
              <NavigationRow label={form} count={n + 1} state={n ? 'default' : 'selected'} />
            ))}
          </div>
          <h3>Relationships</h3>
          <NavigationRow label={title} count={1} change="panel=contents" />
        </div>
      ))}
    </div>
  );
}
export function SidePanels() {
  return (
    <>
      <div data-adg-state="panel=none" />
      <aside hidden class={'absolute top-[68px] left-3 w-[260px] p-4 ' + floating} data-adg-state="panel=contents">
        <header class="flex justify-between items-center mb-1 font-semibold">
          {boards.map(([layer], i) => (
            <span hidden={!!i} data-adg-state={'layer=' + layer}>
              {layer}
            </span>
          ))}
          <CloseButton change="panel=" />
        </header>
        {boards.map(([layer, title, source, ...forms], i) => (
          <div hidden={!!i} data-adg-state={'layer=' + layer}>
            <NavigationRow label={title} count={1} change="panel=" />
            <NavigationRow label={source} count={forms.length} change="panel=inspect" />
          </div>
        ))}
      </aside>
      <aside hidden class={'absolute top-[68px] right-3 p-3 w-80 ' + floating} data-adg-state="panel=comments">
        <Comments />
      </aside>
      <aside hidden class={'absolute top-[68px] right-3 w-[300px] p-4 ' + floating} data-adg-state="panel=inspect">
        <Inspector />
      </aside>
      <aside hidden class={'absolute top-[68px] right-3 w-[210px] p-2 ' + floating} data-adg-state="panel=filters">
        {['All frames', 'Playable', 'Recently updated'].map(title => (
          <button class="block p-2" data-adg-set="panel=">
            {title}
          </button>
        ))}
      </aside>
      <button
        hidden
        data-adg-state="panel=map"
        data-adg-set="panel="
        class={'absolute bottom-4 right-4 p-4 ' + floating}
      >
        <div class="w-48 h-24 grid place-items-center bg-canvas">
          <span class="bg-surface border border-iris h-12 w-44" />
        </div>
      </button>
    </>
  );
}
export default () => [
  <Frame
    width={620}
    height={64}
    variants={boards.map(([layer]) => ({
      name: layer.toLowerCase(),
      title: layer,
      children: (
        <div class={'grid place-items-center size-full ' + type}>
          <LayerBar active={layer} />
        </div>
      ),
    }))}
  />,
  <Frame name="comments" title="批注列表" width={320} subjects="Comments">
    <div class={type + ' p-3 w-full ' + floating}>
      <Comments />
    </div>
  </Frame>,
  <Frame name="inspector" title="检查器" width={300} subjects="Inspector">
    <div class={type + ' p-4 w-full ' + floating}>
      <Inspector />
    </div>
  </Frame>,
];
