import { Frame, Icon } from 'adg';
import { Mark, Tool, NavigationRow, ReplyEditor } from '../components/controls.tsx';
import { task } from '../fixtures/review.ts';
import { floating } from '../fixtures/display.ts';

export function TaskHeader() {
  return (
    <header class="flex h-[68px] items-center bg-surface-section border-b border-hairline">
      <div class="flex items-center w-[259px] gap-[9px] pl-5 pr-4 h-full border-r border-hairline">
        <Mark />
        <b class="text-[19px] tracking-[-0.045em] font-[680] mr-auto">ADG</b>
        <Tool icon="panel-left" label="项目中心" to="surfaces/projects#home" />
      </div>
      <div class="flex items-center gap-3.5 px-[26px] flex-1">
        <h1 class="flex items-center gap-1.5 text-title font-[610] tracking-[-0.017em]">
          {task.title}
          <Icon name="chevron-down" size={13} />
        </h1>
        <span class="text-meta pt-1 text-text-secondary">{task.summary}</span>
        <div class="flex items-center ml-auto -mr-2 gap-0.5 text-meta text-text-secondary">
          {task.items.map(({ id }, i) => (
            <div class="flex items-center gap-0.5" hidden={!!i} data-adg-state={'item=' + id}>
              <Tool icon="chevron-left" label="上一项" change={i ? 'item=' + task.items[i - 1].id : undefined} />
              <span class="w-[41px] text-center tabular-nums">{i + 1} / 3</span>
              <Tool
                icon="chevron-right"
                label="下一项"
                change={i + 1 < task.items.length ? 'item=' + task.items[i + 1].id : undefined}
              />
            </div>
          ))}
        </div>
        <i class="h-[18px] w-px bg-border" />
        <Tool icon="sliders-horizontal" label="显示设置" change="mode=split" />
        <Tool icon="images" label="评审报告" to="surfaces/report#changes" />
        <button class="flex gap-[7px] items-center bg-surface h-[34px] px-3.5 shadow-lift rounded-field font-[550]">
          <Icon name="link-2" size={16} />
          复制链接
        </button>
      </div>
    </header>
  );
}
export function ReviewRail() {
  return (
    <nav class="flex flex-col h-full bg-surface-section border-r border-hairline">
      <div class="pt-6 mb-[27px] pl-[25px] pr-[21px] flex items-center justify-between">
        <b class="font-[610] text-section tracking-[-0.02em]">评审目录</b>
        <button
          data-adg-set="item=send"
          class="text-meta text-coral flex items-center gap-1 rounded-keycap bg-coral/10 px-2 h-[25px]"
        >
          <Icon name="circle-alert" size={12} />1 需关注
        </button>
      </div>
      {task.items.map(({ group, title, id }, i) => (
        <div class={i === 1 ? 'mt-[27px]' : i === 2 ? 'mt-1' : ''}>
          {i !== 2 && <h2 class="pl-6 text-meta font-medium text-text-secondary mb-2">{group}</h2>}
          <button
            class="mx-[13px] px-3 h-[62px] w-[232px] flex gap-3 items-center rounded-field text-left hover:bg-surface-sunken has-[[data-adg-state]:not([hidden])]:text-iris has-[[data-adg-state]:not([hidden])]:bg-iris-soft"
            data-adg-set={'item=' + id}
          >
            <i data-adg-state={'item=' + id} hidden={!!i} class="absolute" />
            <span class="w-[62px] h-10 rounded-row bg-canvas outline outline-hairline flex items-center justify-center">
              {i === 2 ? (
                <Icon name="loader" size={16} class="text-coral" />
              ) : (
                <span class="w-12 h-3 bg-surface rounded-keycap border-y-4 border-surface-sunken" />
              )}
            </span>
            <span class="grid gap-[3px]">
              <strong class="font-[560] leading-5">{title}</strong>
              <span class="flex items-center text-caption gap-1 leading-[17px]">
                <Icon name={['columns-2', 'app-window', 'circle-alert'][i]} size={12} />
                {['画面对照', '实际实现', '待验证'][i]}
              </span>
            </span>
          </button>
        </div>
      ))}
      <div class="border-t border-hairline flex justify-end pr-4 py-3.5 mt-auto">
        <Tool icon="keyboard" label="键盘快捷键" />
      </div>
    </nav>
  );
}
const modes = [
  ['pair', '并排', 'columns-2'],
  ['split', '滑动对照', 'square-split-horizontal'],
  ['before', '改动前'],
  ['after', '实际实现'],
];
export function ReviewDock({ mode }: { mode: string }) {
  return (
    <div class={floating + ' p-[7px] flex gap-[10px] items-center'}>
      <div class="flex gap-0.5">
        {modes.map(([id, label, icon]) => (
          <button
            class={
              'flex gap-[7px] font-[520] rounded-row items-center px-[13px] h-[35px] ' +
              (id === mode ? 'bg-accent text-on-accent' : 'text-text-secondary')
            }
            data-adg-set={'mode=' + id}
          >
            {icon && <Icon name={icon} size={16} />}
            <span>{label}</span>
          </button>
        ))}
        <button
          class="text-text-secondary px-[13px] flex gap-[7px] items-center font-[520]"
          data-adg-to="surfaces/report#changes"
        >
          <Icon name="layers" size={16} />
          像素差异
        </button>
      </div>
      {mode !== 'split' && <Tool icon="scan-search" label="放大" change="mode=after" />}
      <Tool icon="maximize-2" label="查看控件" to="surfaces/controls#controls" />
    </div>
  );
}
function Caption({ before }: { before: boolean }) {
  return (
    <div class="flex gap-2 px-px h-[38px] pt-[7px] items-start text-meta text-text-secondary font-[560]">
      <i class={'mt-1.5 size-1.5 rounded-pill ' + (before ? 'bg-text-tertiary' : 'bg-coral')} />
      <span>{before ? '改动前' : '实际实现'}</span>
    </div>
  );
}
function Pane({ mode }: { mode: string }) {
  const split = mode === 'split',
    before = mode === 'before';
  return (
    <div class="flex-1">
      <div class="flex justify-between pr-1">
        <Caption before={split || before} />
        {split ? (
          <Caption before={false} />
        ) : (
          <span class="mr-2 flex gap-4 pt-2 text-text-secondary">
            <Icon name="copy" size={14} />
            <Icon name="download" size={14} />
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label="Project Home"
        class="aspect-[2] grid place-items-center bg-canvas shadow-float rounded-card"
      >
        <div
          inert
          aria-hidden="true"
          class={'w-80 rounded-panel p-4 bg-surface leading-[1.2] ' + (split ? 'scale-[2.26]' : 'scale-[1.117]')}
        >
          <div class={split ? 'rounded-row bg-linear-to-r from-surface from-50% to-canvas to-50%' : ''}>
            <NavigationRow state={before || split ? 'default' : 'selected'} />
          </div>
        </div>
      </div>
    </div>
  );
}
export function ComparisonStage({ mode }: { mode: string }) {
  const split = mode === 'split';
  return (
    <div class="flex flex-col h-full items-center">
      <div
        class={
          'relative my-auto flex gap-[22px] items-center ' +
          (split ? 'w-[1086px] h-[581px]' : mode === 'pair' ? 'w-full' : 'w-[900px]')
        }
      >
        {mode === 'pair' ? (
          <>
            <Pane mode="before" />
            <Pane mode="after" />
          </>
        ) : (
          <Pane mode={mode} />
        )}
        {split && (
          <button
            aria-label="恢复并排"
            class="absolute top-[38px] bottom-0 left-1/2 w-0.5 bg-iris"
            data-adg-set="mode=pair"
          >
            <span class="absolute -left-3 top-1/2 rounded-pill p-1 bg-iris text-on-accent">
              <Icon name="chevrons-left-right" size={16} />
            </span>
          </button>
        )}
      </div>
      <div class="pt-8 pb-9">
        <ReviewDock mode={mode} />
      </div>
    </div>
  );
}
export function ReviewDesk() {
  return (
    <div class="px-[43px] pt-10 h-full bg-[radial-gradient(var(--dot)_1px,transparent_1px)] bg-size-[16px_16px]">
      {task.items.map((item, i) => (
        <div hidden={!!i} class="h-full" data-adg-state={'item=' + item.id}>
          <div class="h-[94px]">
            <div class="flex gap-3.5 items-baseline">
              <h2 class="text-[29px] font-[620] leading-[38px] tracking-[-0.04em]">{item.title}</h2>
              {i !== 2 && <span class="text-meta text-text-secondary">480 × 240</span>}
            </div>
            <p class="text-section text-text-secondary mt-2.5 leading-[1.75]">
              {'note' in item ? item.note : item.gap}
            </p>
          </div>
          {i === 0 ? (
            modes.map(([id], j) => (
              <div class="h-[698px]" hidden={!!j} data-adg-state={'mode=' + id}>
                <ComparisonStage mode={id} />
              </div>
            ))
          ) : i === 1 ? (
            <div class={'p-4 w-80 mx-auto mt-32 ' + floating}>
              <ReplyEditor filled change="item=" />
            </div>
          ) : (
            <button class="text-iris" data-adg-set="item=">
              返回画面对照
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
export default () => (
  <Frame
    width={600}
    height={88}
    variants={modes.map(([mode, title]) => ({
      name: mode,
      title,
      children: (
        <div class="text-body size-full grid place-items-center">
          <ReviewDock mode={mode} />
        </div>
      ),
    }))}
  />
);
