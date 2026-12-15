import { Frame, Icon } from 'adg';
import mark from '../art/adg-mark.svg?url';
import { type } from '../fixtures/display.ts';

export function Mark({ size = 30 }: { size?: number }) {
  return <img alt="" src={mark} width={size} height={size} />;
}

export function Tool({
  icon,
  label,
  change,
  to,
  active = false,
}: {
  icon: string;
  label: string;
  change?: string;
  to?: string;
  active?: boolean;
}) {
  return (
    <button
      class={
        'size-8 rounded-row grid place-items-center ' +
        (active ? 'bg-iris-soft text-iris' : 'text-text-secondary hover:bg-surface-sunken')
      }
      aria-label={label}
      data-adg-set={change}
      data-adg-to={to}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}
export function NavigationRow({
  state = 'default',
  label = 'Project Home',
  count = 3,
  change,
}: {
  state?: string;
  label?: string;
  count?: number;
  change?: string;
}) {
  return (
    <button
      class={
        'flex w-full items-center px-2 gap-2 rounded-row h-7 disabled:opacity-50 hover:bg-surface-section ' +
        (state === 'selected' ? 'bg-canvas' : '')
      }
      data-adg-set={change}
      disabled={state === 'disabled'}
      aria-current={state === 'selected' ? 'true' : undefined}
    >
      <Icon name="app-window" size={14} class="text-text-tertiary" />
      <span>{label}</span>
      <span class="ml-auto text-meta text-text-tertiary">{count}</span>
    </button>
  );
}
export function ReplyEditor({ filled = false, change }: { filled?: boolean; change?: string }) {
  return (
    <div class="grid gap-[7px]">
      <textarea
        class="h-[65px] p-2 resize-none rounded-row border border-hairline"
        placeholder="Reply…"
        aria-label="Reply"
        data-adg-set={filled ? undefined : 'draft=filled'}
      >
        {filled ? 'Please review this interaction.' : ''}
      </textarea>
      <button
        class="justify-self-end h-7 px-3 rounded-row bg-accent text-on-accent font-[550] disabled:opacity-50"
        disabled={!filled}
        data-adg-set={change}
      >
        Reply
      </button>
    </div>
  );
}
export function CloseButton({ change }: { change?: string }) {
  return (
    <button
      aria-label="Close thread"
      data-adg-set={change}
      class="grid size-[26px] place-items-center rounded-row hover:bg-surface-sunken text-text-secondary text-[18px] leading-none"
    >
      ×
    </button>
  );
}
export function Glyphs() {
  return (
    <div class="flex gap-4">
      {['component', 'app-window', 'message-square', 'panel-right'].map(name => (
        <Icon name={name} size={24} />
      ))}
    </div>
  );
}
const specimen = { width: 480, height: 240, capture: { page: true } } as const;
function preview(children: unknown) {
  return (
    <div class={'grid place-items-center size-full ' + type}>
      <div class="w-80 rounded-panel p-4 bg-surface">{children}</div>
    </div>
  );
}
export default () => [
  <Frame
    {...specimen}
    name="row"
    title="导航行"
    subjects="NavigationRow"
    fixture="component.row-default"
    samples={['selected', 'disabled'].map(state => ({
      name: 'row-' + state,
      title: state === 'selected' ? '已选中' : '不可用',
      state: 'row=' + state,
      fixture: 'component.row-' + state,
    }))}
  >
    {preview(
      ['default', 'selected', 'disabled'].map(state => (
        <div data-adg-state={'row=' + state} hidden={state !== 'default'}>
          <NavigationRow state={state} change={state === 'selected' ? 'row=' : 'row=selected'} />
        </div>
      )),
    )}
  </Frame>,
  <Frame
    {...specimen}
    name="editor"
    title="回复编辑器"
    subjects="ReplyEditor"
    fixture="component.editor-empty"
    samples={[{ name: 'filled', title: '已填写', state: 'draft=filled', fixture: 'component.editor-filled' }]}
  >
    {preview(
      <>
        <div data-adg-state="draft=empty">
          <ReplyEditor />
        </div>
        <div data-adg-state="draft=filled" hidden>
          <ReplyEditor filled change="draft=" />
        </div>
      </>,
    )}
  </Frame>,
  <Frame {...specimen} name="close" title="关闭按钮" subjects="CloseButton" fixture="component.close">
    {preview(<CloseButton />)}
  </Frame>,
  <Frame {...specimen} name="icons" title="控件图标" subjects="Glyphs" fixture="component.icons">
    {preview(<Glyphs />)}
  </Frame>,
];
