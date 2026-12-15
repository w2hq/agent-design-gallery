import { Frame } from 'adg';
import { desktop } from '../fixtures/display.ts';
import { ProjectList, HubBar, Instances } from '../modules/catalog.tsx';
function home(phone: boolean) {
  return (
    <main class="size-full bg-surface-section text-body leading-normal">
      <div class={phone ? 'mx-4' : 'mx-auto max-w-[1100px]'}>
        <HubBar phone={phone} />
        {['all', 'atlas', 'empty'].map(filter => (
          <div class={phone ? 'pt-5' : 'pt-7'} hidden={filter !== 'all'} data-adg-state={'filter=' + filter}>
            <ProjectList filter={filter} phone={phone} />
            {filter !== 'empty' && <Instances phone={phone} filter={filter} />}
          </div>
        ))}
      </div>
    </main>
  );
}
export default () => [
  <Frame
    {...desktop}
    name="home"
    title="项目和实例"
    fixture="hub.populated"
    samples={[
      { name: 'search', title: '项目搜索', state: 'filter=atlas', fixture: 'hub.search' },
      { name: 'empty', title: '没有搜索结果', state: 'filter=empty', fixture: 'hub.search-empty' },
    ]}
  >
    {home(false)}
  </Frame>,
  <Frame name="phone" title="手机布局" width={390} height={844} capture={{ page: true }} fixture="hub.phone">
    {home(true)}
  </Frame>,
];
