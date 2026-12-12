export const taskStyles = `
:root{--ink:var(--text);--muted:var(--text-secondary);--panel:var(--surface);--top:var(--surface);--line:var(--border);--nav-tint:var(--surface-sunken);--light-well:var(--review-well);--dark-well:var(--review-well);--iris:light-dark(#5546ba,#c7beff);color-scheme:light}
:root[data-theme="dark"]{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--surface-section);color:var(--ink);font:var(--text-body)/1.55 var(--font-ui)}
h1,h2,p,figure{margin:0}
button,a,input{touch-action:manipulation}
button,a{color:inherit;text-decoration:none;border:0;background:none;cursor:pointer;transition:background 150ms ease,transform 150ms ease,color 150ms ease}
button:not(.pane-trigger):active:not(:disabled){transform:scale(.96)}
button:disabled{opacity:.35;cursor:default}
button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--iris);outline-offset:2px}
.bar,.pager,.headline,#modes,figcaption,footer,#actions,#player,#experience>div{display:flex;align-items:center;gap:8px}
.bar{height:62px;padding:0 26px;background:var(--surface);border-bottom:1px solid var(--line);gap:12px}
h1{font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pager{margin-left:auto;flex:none}
.pager button,footer button,figcaption button:not(.enlarge),#experience button{background:var(--surface);border:1px solid var(--line);padding:5px 11px;border-radius:var(--radius-row);font-size:12px;font-weight:540}
.pager button{font-size:17px;line-height:20px;width:33px;padding:5px}
#count{font-variant-numeric:tabular-nums;color:var(--muted);min-width:48px;text-align:center}
.workspace{display:grid;grid-template-columns:220px minmax(0,1fr);min-height:calc(100dvh - 62px)}
nav{padding:20px 14px;background:var(--surface);border-right:1px solid var(--line);overflow-wrap:anywhere}
nav h2{color:var(--muted);font-weight:520;font-size:12px;padding:10px 12px 7px}
nav a+h2{margin-top:18px}
nav a{display:flex;align-items:baseline;gap:12px;padding:10px 12px;border-radius:var(--radius-row);margin-bottom:2px}
nav span{font:11px var(--font-mono);color:var(--text-tertiary)}
nav small{color:var(--danger);margin-left:auto;flex:none}
nav a:hover,.bar button:enabled:hover,footer button:hover,figcaption button:hover,#experience button:hover{background:var(--nav-tint)}
nav a[aria-current],figcaption button:not(.enlarge){background:color-mix(in srgb,var(--iris) 9%,var(--surface));color:var(--iris);font-weight:600;border-color:transparent}
nav a[aria-current] span{color:inherit}
main{width:100%;max-width:1800px;margin-inline:auto;padding:clamp(18px,2.8vw,48px);min-width:0;overflow-wrap:anywhere}
#summary{color:var(--muted);font-size:12px;margin-bottom:12px}
.headline{justify-content:space-between;flex-wrap:wrap;gap:14px}
h2{font-size:23px;letter-spacing:-.02em}
#modes{gap:2px;background:var(--surface-sunken);border-radius:10px;padding:3px;flex-wrap:wrap}
#modes button{font-size:12px;border-radius:7px;min-height:28px;padding:4px 11px;color:var(--muted)}
#modes button:hover{color:var(--iris)}
#modes button[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:0 1px 3px rgb(0 0 0 / 12%);font-weight:570}
#note,#gap,#feedback{margin-top:12px;line-height:1.8}
#note{font-size:14px;color:var(--muted)}
#gap,#feedback{color:var(--danger)}
p:empty,#modes:empty{display:none}
#views{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:start;gap:16px;margin-top:26px}
figure{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-panel);padding:0 9px 9px;min-width:0;box-shadow:0 2px 6px rgb(0 0 0 / 3%)}
figcaption{min-height:48px;padding:6px 4px;font-weight:600;gap:5px}
figcaption button:first-of-type{margin-left:auto}
.media{position:relative;overflow:hidden;border-radius:var(--radius-row);isolation:isolate;background:var(--review-well);text-align:center}
.media>img,.media>video{width:100%;max-height:calc(100dvh - 340px);min-height:80px;object-fit:contain;display:block}
.media.cropped :is(img,video){position:absolute;max-height:none;min-height:0}
.media video{cursor:pointer}
.media .pane-trigger{z-index:1;font-size:0}
.media>button:not(.pane-trigger){padding:50px;color:var(--iris)}
footer{margin-top:18px;flex-wrap:wrap;justify-content:center}
#player{flex:1;max-width:650px}
#player button{flex:none}
#time{font:11px var(--font-mono);color:var(--text-secondary);min-width:45px}
#progress{cursor:pointer}
#gap:not(:empty){padding:10px 14px;background:color-mix(in srgb,var(--danger) 5%,var(--surface));border-radius:var(--radius-row)}
input{min-width:0;flex:1;accent-color:var(--iris)}
#experience{padding:0;overflow:hidden;border:none;border-radius:var(--radius-panel);background:var(--panel);color:var(--ink);max-width:none;max-height:none;width:calc(100% - 24px);height:calc(100% - 24px)}
#experience::backdrop{background:rgb(0 0 0/.55)}
#experience>div{height:48px;padding-inline:14px}
#experience-name{margin-right:auto;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
#experience button{flex:none}
#experience iframe{width:100%;height:calc(100% - 48px);border:none;display:block}
@media(max-width:920px){.workspace{display:block}nav{display:flex;overflow-x:auto;padding:8px 12px;border-bottom:1px solid var(--line)}nav h2{display:none}nav a{white-space:nowrap;gap:6px;padding:7px 10px;margin:0}.bar{padding:0 16px}#views{gap:12px}#modes button{padding:4px 8px}}
@media(max-width:700px){#views{grid-auto-flow:row;margin-top:16px}.bar{height:54px;gap:7px}.bar img{width:22px}h1{font-size:14px}h2{font-size:20px}#note{font-size:13px}.pager{gap:4px}.headline{gap:8px}#player{flex-basis:100%}}
@media(prefers-reduced-motion:no-preference){
  .pager button:enabled:hover:first-child{transform:translateX(-2px)}
  .pager button:enabled:hover:last-child{transform:translateX(2px)}
  .media>img, .media>video{animation:appear .18s ease-out}
  #experience[open]{animation:enter .22s cubic-bezier(.2,.78,.23,1)}
  @keyframes appear{from{opacity:.4}}
  @keyframes enter{from{opacity:0;transform:scale(.985) translateY(5px)}}
}
@media(prefers-reduced-motion:reduce){button,a{transition:none}}
`;
