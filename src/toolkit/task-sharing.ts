import { escape } from './review-controls.ts';
import { glyph, tool } from './review-icons.ts';
import type { Task } from './task-contract.ts';

export type Sharing = 'owner' | { expiresAt: number } | undefined;

export function ownerGallery(target: number | 'cli') {
  if (target !== 'cli')
    return {
      control: `<a id="gallery-submit" class="pill" hidden href="http://127.0.0.1:${target}/gallery" target="_blank" rel="noopener noreferrer" aria-label="加入验收画廊" title="在 AAL 中发起提测（新窗口）">${glyph('ShieldCheck')}<span>加入验收画廊</span></a>`,
    };
  return {
    hint: '<div class="about" id="gallery-cli" hidden><b>提测到 AAL</b><p>在绑定仓库中将 $project 设为 AAL 项目 ID，通过标准输入传入含 version 的 JSON。</p><code>adg gallery submit <span></span> --project="$project" --stdin --confirm --json</code></div>',
  };
}

export function shareControl(sharing: Sharing) {
  if (!sharing)
    return `<button id="copy-link" type="button" aria-label="复制链接" title="复制当前画面链接" class="pill">${glyph('Link2')}<span>复制链接</span></button>`;
  const owner = sharing === 'owner';
  return `${owner ? `<button id="copy-link" type="button" aria-label="分享" title="分享整批评审" class="pill" popovertarget="sharing">${glyph('Share')}<span>分享</span></button>` : ''}
   <span id="guest" ${owner ? 'hidden' : 'data-expires="' + sharing.expiresAt + '"'}>${glyph('Eye')}<span>仅查看</span><time></time></span>`;
}

export function sharePanel(task: Task) {
  return `<div id="share-ui">
  <section id="sharing" popover role="dialog" aria-label="分享评审">
    <div class="head lineup"><h2 class="stretch">分享评审</h2>${tool('close-share', 'X', '关闭分享', '关闭分享', 'popovertarget="sharing" popovertargetaction="hide"')}</div>
    <nav class="tabs"><button id="new-share" aria-pressed="true">限时分享</button><button id="manage-shares" aria-pressed="false">管理链接 <span class="count" id="share-count"></span></button></nav>
    <div id="share-create" class="inner">
      <div class="scope">${glyph('Rows2')}<div class="stretch"><b title="${escape(task.title)}">${escape(task.title)}</b><div class="sub">整批评审 · 共 ${task.items.length} 项</div></div></div>
      <div class="access lineup">${glyph('ShieldCheck')}<div><b>任何拿到链接的人都能直接查看</b><div class="sub">无需 ADG key，仅可查看本批次全部内容。</div></div></div>
      <div class="field lineup"><b class="stretch">有效期</b><span class="hint">${glyph('Clock3')}<span id="share-until"></span></span></div>
      <div class="period" role="group" aria-label="有效期">${[1, 24, 72, 168].map(hours => `<button data-hours="${hours}" aria-pressed="${hours === 24}">${hours <= 24 ? hours + ' 小时' : hours / 24 + ' 天'}</button>`).join('')}</div>
      <div class="choice"><button class="solo" id="add-note" aria-expanded="false">${glyph('Plus')}<span>添加备注</span></button><div class="stretch"></div><button class="solo" id="share-preview">${glyph('Eye')}预览访客视图</button></div>
      <div hidden id="extra"><input maxlength="24" id="share-note" aria-label="链接备注" placeholder="例如，产品组评审（访客不可见）"></div>
      <button id="issue" class="action">${glyph('Link2')}创建并复制链接</button>
    </div>
    <div class="inner" id="share-manage" hidden></div>
    <div class="inner" id="share-result" hidden>
      <div class="success">${glyph('Check')}</div><h2 tabindex="-1">已创建限时链接</h2><p></p>
      <input readonly aria-label="分享链接">
      <div class="lineup"><button id="see-share" class="pill">${glyph('Eye')}访客预览</button><button id="copy-again" class="action">${glyph('Copy')}再次复制</button></div>
    </div>
    <div id="share-status" role="status" hidden></div>
    <div class="foot">${glyph('LockKeyhole')}<div class="stretch"><b>内部链接</b><div class="sub">保留当前位置，需 ADG key</div></div><button class="pill" id="internal">${glyph('Copy')}复制内部链接</button></div>
  </section>
  <div id="visitor-empty" hidden><div>${glyph('Link2Off')}<h2></h2><p>请联系分享者获取新的评审链接。</p></div></div>
  <div class="lineup" id="visitor" hidden><b class="solo">访客预览</b><button class="solo">有效</button><button class="solo">已过期</button><button class="solo">已撤销</button><span class="divider"></span><button class="solo" id="return-share">${glyph('Undo2')}返回分享</button></div>
  </div>`;
}

export const guestStyles = `
#guest{display:flex;align-items:center;gap:7px;color:var(--muted);font-size:12px;white-space:nowrap}
@media(max-width:720px){#guest{font-size:11px}#guest svg,#guest>span{display:none}}
`;
export const shareStyles = `
:root:has(#sharing:popover-open) #copy-link{color:var(--iris);border-color:color-mix(in srgb,var(--iris) 28%,transparent);background:var(--iris-soft)}
#sharing{position:fixed;inset:calc(var(--bar) - 6px) 24px auto auto;padding:0;margin:0;width:min(406px,calc(100vw - 24px));max-height:calc(100dvh - var(--bar) - 10px);overflow:auto;overscroll-behavior:contain;color:var(--text);background:var(--surface);border:1px solid var(--hairline);border-radius:18px;box-shadow:var(--shadow-menu)}
#copy-link[popovertarget]:hover .glyph{transform:translateY(-1px)}
#sharing::backdrop{background:var(--hairline);top:var(--bar)}
:root.preview-share :is(#copy-link,#offline,.original,#standalone,#gallery-submit,#gallery-cli){display:none}
#gallery-submit{flex:none;white-space:nowrap;margin-left:5px}
#gallery-submit:is(:hover,:focus-visible){color:var(--iris);background:var(--iris-soft)}
#gallery-cli code{display:block;margin-top:7px;user-select:all}
#preferences:has(#gallery-cli){max-height:calc(100dvh - var(--bar) - 10px);overflow:auto}
@media(max-width:970px){
  #gallery-submit span{display:none}
  #gallery-submit{margin-left:0;background:transparent;border:0;box-shadow:none;width:32px;color:var(--muted)}
  #gallery-submit .glyph{width:18px;height:18px}
}
:root.preview-share body{display:flex;height:100dvh;flex-direction:column;padding-bottom:68px}
:root.preview-share .workspace{flex:1;min-height:0}
:root.preview-share .bar{flex:none}

#share-ui{display:contents}
@scope (#share-ui) {
#sharing .scope b{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.scope>.glyph{background:var(--iris-soft);color:var(--iris);padding:11px;width:44px;height:44px;border-radius:10px}
.scope img{object-fit:contain}
#share-status{font-size:12px;padding:0 21px 12px;color:var(--iris);overflow-wrap:anywhere}
#sharing .confirm{background:var(--paper);padding:12px;border-radius:10px;margin:5px 0}
.confirm .sub{margin:5px 0 12px}.confirm .lineup{justify-content:flex-end}.confirm .remove{color:var(--surface);background:var(--danger)}
#sharing .rec .lineup{gap:2px}
.lineup,.action,.tabs,.period,.solo,.scope,.foot,.rec,.hint,.choice{display:flex;align-items:center}
.lineup{gap:10px}.stretch{flex:1;min-width:0}.head{padding:15px 14px 9px 21px}
#sharing h2,#visitor-empty h2{font-size:17px;font-weight:650;letter-spacing:-.25px}
#sharing b{font-weight:590}.tabs{padding:0 21px;gap:24px;border-bottom:1px solid var(--line)}
.tabs button{padding:0;height:38px;display:flex;align-items:center;gap:6px;color:var(--muted);position:relative;font-weight:540}
.tabs button[aria-pressed=true]{color:var(--iris);font-weight:620}
.tabs button[aria-pressed=true]:after{content:"";position:absolute;bottom:-1px;height:2px;background:currentColor;width:100%;border-radius:2px}
.count{font-size:11px;min-width:19px;line-height:18px;text-align:center;background:var(--surface-sunken);border-radius:6px}
.inner{padding:20px 21px}
.scope{gap:13px;margin-bottom:14px}
.scope img{width:80px;height:50px;border-radius:7px;box-shadow:0 0 0 1px var(--hairline)}
.scope b{display:block;font-size:14px;margin-bottom:3px}
.sub,.hint{font-size:12px;color:var(--muted);line-height:1.55}
.hint{gap:7px}.hint svg{width:15px;height:15px}
.access{background:var(--surface-section);border-radius:10px;padding:11px 12px;gap:10px;align-items:flex-start}
.access .glyph{margin-top:2px;color:var(--iris)}
.access .sub{margin-top:3px}
.field{margin:20px 0 9px}.period{border-radius:10px;background:var(--surface-sunken);padding:3px;gap:2px}
.period button{flex:1;min-width:0;text-align:center;padding:0;height:31px;color:var(--muted);border-radius:8px}
.period button[aria-pressed=true]{background:var(--surface);box-shadow:var(--shadow-lift);color:var(--iris);font-weight:620}
#sharing button:not(.action,.remove):hover:enabled{color:var(--iris)}.field .hint{font-variant-numeric:tabular-nums}
.action,.solo{justify-content:center;gap:7px;border-radius:10px;font-weight:560}
.action{background:var(--iris);color:var(--surface);width:100%;height:40px;font-size:14px}
.action:hover:enabled{background:color-mix(in srgb,var(--iris) 90%,var(--text));color:var(--surface)}
.action:active{transform:translateY(1px)}.action .glyph{width:16px;height:16px;stroke-width:2}
.choice{margin:12px 0 16px;gap:4px}
.solo{height:32px;padding:0 7px;color:var(--muted);font-size:12px}
.solo:hover,.rec:hover{background:var(--touch)}
.solo svg,.rec svg{width:15px;height:15px}
.foot{padding:14px 21px;gap:11px;border-top:1px solid var(--line);background:var(--paper)}
.foot>.glyph{color:var(--muted)}
.foot .pill{min-height:31px;font-size:12px;padding:0 11px;gap:6px;border-radius:8px}
.foot .pill svg{width:14px;height:14px}
#sharing input{width:100%;font:inherit;padding:8px 10px;border:1px solid var(--line);color:inherit;border-radius:9px;background:var(--surface)}
#extra{margin:0 0 15px}.choice:has(+ #extra:not([hidden])){margin-bottom:7px}
#sharing .rec{gap:10px;padding:12px 8px;border-radius:10px;margin:0 -8px}.rec .tool{width:29px;height:30px}
.rec .cap{display:grid;place-items:center;background:var(--iris-soft);color:var(--iris);width:32px;height:32px;border-radius:10px;flex:none}
.rec strong{display:block;font-size:13px;font-weight:580;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rec .sub{margin-top:2px;font-size:11.5px}
.stale .cap{background:var(--surface-sunken);color:var(--muted)}
.stale strong{color:var(--muted)}.danger:hover{color:var(--danger)!important}
.sep{border-top:1px solid var(--line);padding-top:15px;margin-top:12px}
#visitor-empty{display:grid;place-items:center;height:100%;text-align:center;background:var(--paper);position:absolute;inset:0;z-index:7}
#visitor-empty svg,.success{display:grid;place-items:center;background:var(--iris-soft);border-radius:14px;color:var(--iris);padding:12px;width:48px;height:48px;margin:0 auto 14px}
.success .glyph{width:24px;height:24px}#visitor-empty p,#share-result p{color:var(--muted);margin:7px 0 20px}
#share-result{text-align:center;padding-top:26px}#share-result input{font:12px var(--font-mono);background:var(--paper)}
#share-result .lineup{margin-top:15px}#share-result .pill{height:40px}
#visitor{position:fixed;z-index:8;bottom:10px;left:50%;transform:translateX(-50%);border-radius:13px;box-shadow:var(--shadow-menu);padding:6px 9px;background:var(--surface);border:1px solid var(--hairline);gap:6px;white-space:nowrap}
#visitor button[aria-pressed=true]{background:var(--iris-soft);color:var(--iris)}
@media(max-width:720px){
 #sharing{inset:auto 0 0;width:100%;max-width:none;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}
 .inner,.foot{padding-inline:17px}#visitor,.choice{gap:0}.solo{padding-inline:5px}.field .hint,.foot .sub{font-size:11px}.period button{height:36px}.scope img{width:68px;height:43px}
}
@media(max-width:360px){.scope{gap:8px}.scope b{font-size:13px}.foot{gap:6px}.foot>.glyph{display:none}.foot .pill{padding-inline:6px}}
}
`;
