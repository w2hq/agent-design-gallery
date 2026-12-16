export const taskStyles = `
:root{
  color-scheme:light;
  --panel:var(--surface);--top:var(--surface);--ink:var(--text);--muted:var(--text-secondary);--line:var(--border);
  --light-well:var(--review-well);--dark-well:var(--review-well);--nav-tint:var(--surface-sunken);
  --rail:clamp(204px,min(17.5vw,calc(29.4dvh - 41px)),260px);--bar:60px;--padding:clamp(24px,2.15vw,48px);
  --paper:color-mix(in srgb,var(--surface-section) 72%,var(--surface));--active:color-mix(in srgb,var(--iris) 8%,var(--surface));
  --touch:color-mix(in srgb,var(--text) 5%,transparent);--stage:color-mix(in srgb,var(--canvas) 58%,var(--surface-section));
  --grid:color-mix(in srgb,var(--text) 8%,transparent);
  --primary:var(--accent);--primary-ink:var(--on-accent);
}
:root[data-theme=dark]{color-scheme:dark;--stage:var(--canvas);--paper:var(--surface-section)}
*{box-sizing:border-box}
body{margin:0;overflow:hidden;background:var(--paper);color:var(--text);font:var(--text-body)/1.55 var(--font-ui);-webkit-font-smoothing:antialiased}
h1,h2,h3,p,figure{margin:0}
a,button,input{touch-action:manipulation;outline-offset:3px}
a,button{color:inherit;text-decoration:none;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent}
button{font:inherit;white-space:nowrap}
button:disabled{opacity:.36;cursor:default}
button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--iris)}
.glyph{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}
.bar,.brand,.pill,.item-head,.item-title,#prototype-tools,.segment,.tools,.dock,#actions,#modes,#player,.transport,#marks,.rail-head,.rail-foot,.ref,.entry>span,#pending,.split-title,#views figcaption,#guide>div,#guide p{display:flex;align-items:center}
.tool,.segment button,.secondary button,#rate{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0;flex:none;outline-offset:1px;border-radius:9px}
.tool{width:34px;height:34px;color:var(--muted)}
.tool:hover:not(:disabled),.secondary button:hover,#rate:hover,#views .enlarge:hover{background:var(--touch);color:var(--text)}
.tool:focus-visible{color:var(--iris)}
.divider{width:1px;background:var(--line);height:18px;flex:none;margin:0 7px}
.bar{height:var(--bar);gap:6px;padding-right:26px;position:relative;background:var(--paper);box-shadow:inset 0 -1px 0 var(--line);z-index:3}
.brand{width:var(--rail);min-width:max-content;padding:0 16px 0 23px;gap:9px;flex:none;height:100%;box-shadow:inset -1px 0 0 var(--line)}
.brand img{display:block;margin-left:-3px}
.brand b{font-size:19px;font-weight:680;letter-spacing:-.045em}
.brand .tool{margin-left:auto}
.brand .tool .glyph{width:18px;height:18px}
.item-title{margin:0 auto 0 18px;min-width:0;gap:12px}
h1{font-size:17px;font-weight:610;letter-spacing:-.025em}
h1,.ref,.entry strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#media-info{flex:none;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.about{font-size:12px;color:var(--muted);margin:7px 2px 0;border-top:1px solid var(--hairline);padding:12px 8px 4px;overflow-wrap:anywhere}
.about b{font-weight:540}
.about p{white-space:pre-wrap;margin-top:6px}
#keys kbd{margin-left:auto;color:var(--muted)}
#export-options{position:fixed;max-height:calc(100dvh - var(--bar) - 8px);inset:calc(var(--bar) - 5px) 12px auto auto;margin:0;padding:8px;width:208px;color:var(--text);background:var(--surface);border-radius:14px;border:1px solid var(--hairline);box-shadow:var(--shadow-menu)}
#export-options h3{font-size:12px;color:var(--muted);margin:6px 10px}
#export-options button{display:flex;align-items:center;justify-content:space-between;gap:20px;border-radius:8px;padding:8px 10px;width:100%;font-weight:600;font-variant-numeric:tabular-nums}
#export-options button:hover:enabled{background:var(--touch);color:var(--iris)}
#export-options span{font-size:12px;font-weight:400;color:var(--muted)}
#export-current:is(:hover,[aria-busy=true]),:root:has(#export-options:popover-open) #export-current{color:var(--iris)}
.pill{gap:7px;justify-content:center;border:1px solid var(--hairline);background:var(--surface);border-radius:10px;box-shadow:0 1px 2px var(--touch);min-height:34px;padding:0 13px;font-weight:550;font-size:13px}
.pill .glyph{width:16px;height:16px}
.pill:hover{box-shadow:var(--shadow-lift);border-color:color-mix(in srgb,var(--text) 18%,transparent)}
#copy-link{margin-left:5px}
#copy-view:hover .glyph{transform:rotate(-6deg)}
#copy-link:hover .glyph{transform:rotate(-18deg)}
#copy-view[aria-busy=true]{color:var(--iris)}
#settings[aria-expanded=true],#loupe[aria-pressed=true]{background:var(--iris-soft);color:var(--iris)}
#preferences{position:fixed;inset:calc(var(--bar) - 6px) clamp(16px,6vw,90px) auto auto;margin:0;width:min(306px,calc(100vw - 24px));padding:17px 13px 11px;border-radius:19px;border:1px solid var(--hairline);color:var(--text);background:var(--glass);box-shadow:inset 0 1px var(--glass),var(--shadow-menu);backdrop-filter:blur(30px) saturate(1.5);transform-origin:85% 0}
#preferences h3{font-size:13px;font-weight:600;margin:0 8px 11px}
.appearances{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.appearances button{position:relative;display:grid;gap:8px;text-align:center;padding:7px;border-radius:12px;font-size:12px;color:var(--muted)}
.appearances button:hover,.options :is(button,a):hover{background:var(--touch)}
.appearances [aria-pressed=true]{color:var(--iris);background:var(--iris-soft);font-weight:600}
.appearances .glyph{position:absolute;right:2px;top:3px;width:16px;height:16px;padding:3px;color:var(--surface);background:var(--iris);stroke-width:3.5;border-radius:100%;opacity:0;transform:scale(.4)}
.appearances [aria-pressed=true] .glyph{opacity:1;transform:scale(1)}
.mini{display:grid;grid-template-columns:22% 1fr 1fr;gap:4px;height:47px;padding:8px 5px 10px;border-radius:7px;overflow:hidden;position:relative;align-items:center;box-shadow:inset 0 0 0 1px rgb(42 34 67/.12);background:linear-gradient(125deg,#f7f6fc 49%,#25252e 50%)}
.mini i{height:86%;border-radius:3px;box-shadow:0 1px 4px rgb(20 18 45/.12);background:linear-gradient(145deg,#bdb1ff,#7968c3)}
.mini i:first-child{height:100%;background:linear-gradient(to bottom,#cbc4fa 28%,transparent 28% 36%,#dddde6 36% 64%,transparent 64% 72%,#e6e6ee 72%)}
.mini i:last-child{background:linear-gradient(145deg,#f9d5c4,#cf866e)}
.mini::after{position:absolute;content:"";height:4px;width:22px;bottom:4px;left:45%;border-radius:4px;background:#a6a2b6}
[data-appearance=light] .mini{background:#f7f6fc}
[data-appearance=dark] .mini{background:#25252e}
[data-appearance=dark] i:first-child{filter:brightness(.56)}
.options{padding-top:7px;border-top:1px solid var(--hairline);margin:12px 2px 0}
.options :is(button,a){width:100%;height:40px;padding:0 8px;display:flex;align-items:center;gap:10px;border-radius:9px}
.options .glyph{color:var(--muted)}
.options button span{display:block;margin-left:auto;padding:2px;background:color-mix(in srgb,var(--text) 20%,var(--surface));border-radius:12px;width:32px;height:19px;box-shadow:inset 0 1px 2px var(--hairline)}
.options button span:before{content:"";display:block;width:15px;height:15px;background:white;border-radius:100%;box-shadow:0 1px 3px rgb(17 12 29/.24)}
.options [aria-checked=true] span{background:var(--iris)}
.options [aria-checked=true] span:before{transform:translateX(13px)}
.primary{color:var(--primary-ink);background:var(--primary);border:1px solid var(--hairline);box-shadow:inset 0 1px 0 var(--hairline),var(--shadow-lift);padding-inline:16px;min-height:37px}
.primary:hover{background:color-mix(in srgb,var(--primary) 88%,var(--iris));box-shadow:var(--shadow-float)}
.primary .glyph{fill:currentColor;stroke-width:1.5}
.workspace{display:flex;height:calc(100dvh - var(--bar));isolation:isolate}
#rail{width:var(--rail);min-width:0;overflow:hidden;flex:none;height:100%;background:var(--paper)}
#outline{display:flex;flex-direction:column;height:100%;width:var(--rail);border-right:1px solid var(--line)}
.rail-head{justify-content:space-between;padding:16px 17px 11px}
.rail-head b{font-size:14px;letter-spacing:-.02em;font-weight:610}
#pending{font-size:12px;font-weight:540;gap:4px;border-radius:8px;color:var(--coral);background:color-mix(in srgb,var(--coral) 9%,transparent);padding:3px 8px}
#pending .glyph{width:14px;height:14px;stroke-width:2}
#pending:hover{background:color-mix(in srgb,var(--coral) 15%,transparent)}
#hide-rail{display:none}
#entries{min-height:0;overflow:auto;flex:1;padding:4px 12px 16px;overscroll-behavior:contain;scrollbar-width:thin;scroll-padding:6px}
#entries h2{font-size:12px;font-weight:540;color:var(--muted);margin:10px 8px 6px;overflow-wrap:anywhere}
#entries a+h2{margin-top:20px}
#entries a{display:grid;grid-template-columns:22px minmax(0,1fr);gap:5px 4px;align-items:start;padding:7px 10px 6px 3px;border-radius:12px;min-width:0;position:relative;color:var(--muted);margin-bottom:5px}
#entries a:hover{background:var(--touch)}
#entries a[aria-current]{background:var(--active);color:var(--iris)}
#entries a[aria-current] .thumb{box-shadow:0 0 0 2px var(--iris),var(--shadow-lift)}
.ordinal{font-size:12px;font-variant-numeric:tabular-nums;text-align:center;font-weight:560}
.thumb{display:grid;place-items:center;position:relative;width:100%;aspect-ratio:1.5;overflow:hidden;border-radius:6px;color:var(--muted);background:var(--surface-sunken);box-shadow:var(--shadow-lift)}
.thumb::after{position:absolute;inset:0;content:"";border-radius:inherit;box-shadow:inset 0 0 0 1px var(--hairline);pointer-events:none}
.thumb :is(img,video){display:block;max-width:100%;width:100%;height:100%;object-fit:contain;position:absolute}
.thumb.clip:after{background:color-mix(in srgb,var(--primary) 20%,transparent)}
.thumb.clip .glyph{z-index:1;color:var(--surface);background:var(--text-secondary);border-radius:100%;stroke-width:1.5}
[data-attention] .thumb:has(>.glyph:only-child){color:var(--coral);background:color-mix(in srgb,var(--coral) 8%,transparent)}
.entry{grid-column:2;display:flex;align-items:center;gap:8px;min-width:0}
.entry strong{font-size:13px;line-height:18px;font-weight:540;min-width:0}
.entry>span{margin-left:auto;font-size:11px;gap:4px;flex:none}
.entry .glyph{width:13px;height:13px}
#entries a[data-attention] .entry>span{color:var(--coral)}
#strip{border-top:1px solid var(--line);background:var(--paper)}
#strip #entries{display:flex;gap:10px;padding:9px 16px;justify-content:safe center;align-items:center;scroll-padding:16px}
#strip h2,#strip .ordinal,#strip .entry>span{display:none}
#strip #entries a{flex:none;display:flex;flex-direction:column;gap:4px;padding:4px 5px 0;margin:0;width:clamp(88px,13vh,138px);align-items:center}
#strip .entry{width:100%;justify-content:center}
#strip .entry strong{font-size:11px;line-height:16px}
#strip a[data-attention] .thumb::before{content:"";position:absolute;top:4px;right:4px;width:8px;height:8px;background:var(--coral);border-radius:50%;z-index:1}
body:has(#strip:not([hidden])){height:100dvh;display:flex;flex-direction:column}
body:has(#strip:not([hidden])) .workspace{flex:1;min-height:0}
:root.studio #strip{display:none}
.rail-foot{justify-content:space-between;padding:10px 16px 12px 24px;gap:6px;border-top:1px solid var(--line);min-height:60px}
#keys{margin-left:auto}
.ref{gap:5px;color:var(--muted);font-size:11px}
.ref .glyph{width:13px;height:13px}
.ref code{font:11px var(--font-mono)}
.rail-foot:has(.original[href])>span.ref{display:none}
.original{border-radius:8px;margin-left:-6px;padding:6px;font-size:12px;color:var(--iris)}
.original:hover{background:var(--iris-soft)}
.original:active{background:var(--active)}
.about .original{width:fit-content;margin-top:6px}
#drawer{width:min(312px,90vw);height:100dvh;margin:0;padding:0;max-height:none;max-width:none;background:var(--paper);border:none;color:var(--text)}
#drawer #outline{width:100%}
#drawer::backdrop{background:rgb(13 11 27 / 26%)}
:root.collapsed #rail{width:0}
:root.collapsed .brand{width:158px}
main{position:relative;overflow:auto;isolation:isolate;display:flex;flex-direction:column;flex:1;min-width:0;background:var(--stage);scrollbar-width:thin}
main::before{position:absolute;inset:0;pointer-events:none;z-index:-1;background-image:radial-gradient(circle,var(--grid) .65px,transparent .85px);background-size:16px 16px;mask-image:linear-gradient(transparent 0%,black 30%,black 75%,transparent);content:""}
.item-head{flex-wrap:wrap;column-gap:12px;row-gap:10px;padding:clamp(16px,2.5vh,32px) var(--padding) 6px;flex:none}
.item-head:has(#note:empty):has(#gap:empty){display:none}
#prototype-tools,#png-tools:not(:empty){display:flex;align-items:center;justify-content:flex-end;gap:3px;min-width:71px}
#png-tools:empty{display:none}
#png-tools button{width:34px;height:34px;color:var(--muted);background:transparent;border:none}
#png-tools button:hover{background:var(--touch);color:var(--text)}
#prototype-tools a:hover{background:var(--touch);color:var(--text)}
#format button span{max-width:12em;text-overflow:ellipsis;overflow:hidden}
#note,#gap{flex-basis:100%;line-height:1.75;color:var(--muted);font-size:14px;text-wrap:pretty;overflow-wrap:anywhere}
#gap{color:var(--coral);font-size:13px}
#gap::before{content:"";width:6px;height:6px;border-radius:50%;display:inline-block;vertical-align:middle;background:currentColor;margin:0 7px 2px 0}
p:empty,.segment:empty,.secondary:empty,#focus-tools:empty{display:none}
.desk{flex:1;min-height:235px;position:relative;margin:20px var(--padding) 14px}
#views{position:absolute;inset:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:clamp(14px,1.6vw,30px)}
#views figure{margin:0;min-width:0;display:grid;place-items:center;min-height:0;position:relative}
.frame{width:100%;min-width:0;max-width:100%;align-self:center}
#views figcaption,.split-title{gap:3px;min-height:38px;padding:0 1px 6px;color:var(--muted);font-size:13px;font-weight:560}
#views figcaption .enlarge{background:transparent;border:0;color:var(--muted);border-radius:7px;width:27px;min-height:27px;height:27px}
#views figcaption .enlarge svg{width:15px;height:15px}
#views figcaption .side{display:inline-flex;align-items:center;gap:7px;min-width:0;margin-right:auto;white-space:nowrap}
#views .side .glyph{width:15px;height:15px;color:var(--text-tertiary)}
#views figcaption .enlarge{opacity:0;pointer-events:none}
#views figure:is(:hover,:focus-within) .enlarge{opacity:1;pointer-events:auto}
@media (hover:none){#views figcaption .enlarge{opacity:1;pointer-events:auto}}
.magnification{display:inline-block;font-variant-numeric:tabular-nums;color:var(--muted);font-size:11px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.magnification:not(:empty){margin:0 7px}
.split-title{justify-content:space-between}
#views .split-title figcaption{min-height:0;padding:0}
.art{display:grid;place-items:center;position:relative;overflow:hidden;isolation:isolate;background:var(--review-well);box-shadow:var(--shadow-float),0 0 0 1px var(--hairline);border-radius:13px}
.layer{position:absolute;inset:0;overflow:hidden}
.layer :is(img,video){position:absolute;display:block;max-width:none;max-height:none;opacity:0}
.layer .ready{opacity:1}
.layer video{cursor:pointer}
.html-preview{background:Canvas;border:0;position:absolute;top:0;left:0;transform-origin:top left;transform:scale(var(--preview-scale));pointer-events:none}
.zoom-html{width:var(--plane-width);height:var(--plane-height);position:relative;overflow:hidden}
.magnifying .html-preview{display:none}
.open-image{position:absolute;inset:0;padding:0;width:100%;cursor:zoom-in;display:grid;place-items:center;outline-offset:-3px}
.open-image .glyph{width:34px;height:34px;padding:8px;position:absolute;right:11px;bottom:11px;border-radius:10px;color:var(--text);background:var(--glass);box-shadow:var(--shadow-lift);backdrop-filter:blur(14px);opacity:0;transform:scale(.86)}
.open-image:is(:hover,:focus-visible) .glyph{opacity:1;transform:scale(1)}
#views.magnifying .art,.magnifying :is(.open-image,video){cursor:crosshair;touch-action:none}
.magnifying .open-image .glyph{display:none}
.lens{position:absolute;left:0;top:0;border-radius:100%;z-index:5;pointer-events:none;outline:3px solid var(--surface);box-shadow:var(--shadow-menu),0 0 0 4px var(--hairline);background:var(--surface)}
.prototype-only .pill{position:relative}
#empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100%;max-width:520px;margin:auto;text-align:center}
#empty>.glyph{width:38px;height:38px;color:var(--coral)}
#empty h3{font-size:21px}
#empty p{font-size:15px;color:var(--muted);line-height:1.85;overflow-wrap:anywhere}
.overlay .layer:first-child{z-index:1;clip-path:inset(0 calc(100% - var(--split)) 0 0)}
.split-handle{position:absolute;left:var(--split);top:0;bottom:0;width:2px;background:var(--iris);z-index:2;transform:translateX(-1px);box-shadow:0 0 0 1px var(--hairline),var(--shadow-float);display:grid;place-items:center}
.split-handle .glyph{position:absolute;width:34px;height:34px;background:var(--iris);color:var(--on-accent);border-radius:18px;padding:7px;box-shadow:var(--shadow-menu),0 0 0 1px var(--line)}
.wipe{position:absolute;inset:0;appearance:none;width:100%;height:100%;padding:0;margin:0;z-index:3;cursor:ew-resize;opacity:0;touch-action:pan-y}
.wipe::-webkit-slider-thumb{appearance:none;width:1px;height:80dvh}
.art:has(.wipe:focus-visible){outline:2px solid var(--iris);outline-offset:3px}
.art:has(.wipe:active) .split-handle .glyph{transform:scale(.9)}
.tools{flex:none;flex-direction:column;gap:12px;align-self:center;max-width:100%;padding:6px 18px clamp(12px,2vh,20px)}
.dock,#player{padding:6px;max-width:100%;border-radius:17px;background:var(--glass);backdrop-filter:blur(24px) saturate(1.25);border:1px solid var(--hairline);box-shadow:inset 0 1px 0 var(--glass),var(--shadow-float);gap:6px}
.dock{width:max-content;overflow-x:auto;overscroll-behavior:contain;scrollbar-width:thin}
#modes{flex:none}
#modes button span{max-width:13em;overflow:hidden;text-overflow:ellipsis}
#views figcaption .side{overflow:hidden}
#views figcaption .side span{overflow:hidden;text-overflow:ellipsis}
.segment{isolation:isolate;position:relative;gap:2px;min-width:0}
.segment:before{content:"";position:absolute;inset:0 auto 0 0;pointer-events:none;z-index:-1;width:var(--width,0);border-radius:10px;background:var(--primary);box-shadow:var(--shadow-lift);transform:translateX(var(--left,0))}
.segment button,.secondary button{height:35px;position:relative;font-size:13px;font-weight:520;color:var(--muted);padding:0 13px;border-radius:10px}
.segment button:hover,.secondary button:hover{color:var(--text)}
.segment button[aria-pressed=true]{color:var(--primary-ink)}
.segment button .glyph,.secondary button .glyph{width:16px;height:16px}
.segment button[aria-pressed=false]:hover{background:var(--touch)}
.secondary{display:flex;align-items:center;gap:2px;flex:none}
.secondary button,#pairs button{gap:6px;padding:0 11px}
#pairs button{display:inline-flex;align-items:center;height:35px;font-size:13px;font-weight:520;border-radius:10px;color:var(--muted)}
.secondary button:hover,#pairs button:hover{background:var(--touch);color:var(--text)}
.secondary button[aria-pressed=true],#pairs button[aria-pressed=true]{background:var(--iris-soft);color:var(--iris);font-weight:580}
#modes:not([hidden])~.secondary::before{content:"";height:19px;margin-right:6px;border-left:1px solid var(--line)}
#pairs{position:fixed;inset:auto;margin:0;width:min(228px,96vw);padding:6px;border:1px solid var(--hairline);background:var(--surface);border-radius:14px;box-shadow:var(--shadow-menu)}
#pairs button{width:100%;justify-content:space-between;flex-direction:row-reverse}
#pairs button span{margin-right:auto;overflow:hidden;text-overflow:ellipsis}
#focus-tools span{display:none}
#modes button[aria-controls] .glyph{width:14px;height:14px}
#player{display:flex;flex-direction:column;width:min(680px,calc(100vw - var(--rail) - 100px));gap:5px;border-radius:18px;padding:9px 12px}
#marks{gap:5px;max-width:100%;overflow:auto;scrollbar-width:thin}
#marks:empty{display:none}
#marks button{padding:4px 9px;border-radius:7px;color:var(--muted);font-size:12px;font-weight:520}
#marks button:hover{background:var(--touch)}
#marks button[aria-pressed=true]{color:var(--iris);background:var(--iris-soft)}
.transport{width:100%;gap:5px;font-variant-numeric:tabular-nums;white-space:nowrap}
#rate{width:42px;min-height:32px;font-weight:600}
#play{background:var(--primary);color:var(--primary-ink);border-radius:50%;width:32px;height:32px}
#play:hover{background:color-mix(in srgb,var(--primary) 82%,var(--iris))}
#play .glyph{width:15px;height:15px;fill:currentColor}
#play .glyph:has(use[href="#i-Play"]){transform:translateX(1px)}
.transport span{font-size:11px;color:var(--muted);min-width:42px;text-align:center}
.transport :is(#back,#forward){width:25px}
.timeline{flex:1;min-width:56px;height:32px;display:flex;align-items:center;margin:0 4px}
#progress{height:22px;width:100%;margin:0;padding:0;appearance:none;border-radius:5px;cursor:pointer;background:transparent;accent-color:var(--iris)}
#progress::-webkit-slider-runnable-track{height:4px;border-radius:4px;background:linear-gradient(90deg,var(--iris) var(--played,0%),var(--line) 0)}
#progress::-webkit-slider-thumb{appearance:none;margin-top:-5px;width:14px;height:14px;background:var(--surface);box-shadow:0 0 0 1px var(--hairline),var(--shadow-lift);border-radius:100%}
#progress:active::-webkit-slider-thumb{transform:scale(1.15)}
#progress::-moz-range-track{height:4px;background:var(--line)}
#progress::-moz-range-progress{background:var(--iris)}
#progress::-moz-range-thumb{border-radius:50%;width:14px;height:14px;background:var(--surface);border-color:var(--line)}
.desk:has(#experience:not([hidden])){margin-block:16px}
#experience{position:absolute;inset:0;overflow:clip;overflow-clip-margin:14px}
#experience iframe{position:absolute;left:50%;top:50%;border:none;display:block;transform:translate(-50%,-50%);background:var(--surface);border-radius:12px;box-shadow:var(--shadow-float),0 0 0 1px var(--hairline)}
#experience iframe[aria-busy=true]{visibility:hidden}
.loading{position:absolute;inset:0;display:grid;place-items:center;font-size:13px;color:var(--muted)}
#experience:has(iframe[aria-busy=false]:not([hidden])) .loading{display:none}
#experience iframe:not([width]){width:100%;height:100%}
#guide{padding:0;overflow:hidden;max-width:none;max-height:none;background:var(--surface);color:var(--text);border:1px solid var(--hairline);box-shadow:var(--shadow-menu);border-radius:18px}
#guide::backdrop{background:rgb(12 12 20 / 45%);backdrop-filter:blur(6px)}
#guide>div{height:52px;padding:0 15px 0 20px;gap:5px}
#guide h3{margin-right:auto;min-width:0;font-size:14px;font-weight:600}
#guide{width:min(360px,92vw);padding-bottom:16px}
#guide>div{margin-bottom:6px}
#guide p{gap:5px;padding:5px 22px;min-height:34px}
#guide kbd{padding:2px 6px;border:1px solid var(--line);border-radius:6px;text-align:center;font:12px/16px var(--font-mono);background:var(--surface-section)}
#guide kbd:first-of-type{margin-left:auto}
#feedback,body>.export-status{position:fixed;bottom:auto;top:calc(var(--bar) + 10px);left:50%;transform:translateX(-50%);width:max-content;max-width:88vw;z-index:9;background:var(--tooltip);color:var(--on-tooltip);padding:9px 15px;border-radius:10px;box-shadow:var(--shadow-menu);font-size:13px;pointer-events:none}
:root.studio :is(#rail,.item-head,.bar>:not(#studio)){display:none}
:root.studio .bar{height:0;padding:0;box-shadow:none}
:root.studio #studio{position:absolute;right:5px;top:5px}
.dock:has(#modes[hidden]):has(#format[hidden]),.tools:has(#player[hidden]):has(#modes[hidden]):has(#format[hidden]),:root.studio .dock{display:none}
:root.studio .workspace{height:100dvh}
:root.studio .desk{margin:12px 44px}
:root.studio .tools{padding-bottom:20px}
@media(max-width:1130px){
  :root{--padding:24px}
  .segment button,.secondary button{padding-inline:10px;font-size:12px}
  .segment button .glyph{width:15px;height:15px}
}
@media(max-width:970px){
  .segment button{gap:4px;padding-inline:9px}
}
@media(max-width:880px){
  #player{width:min(640px,calc(100vw - 50px))}
  #preferences{right:14px}
  :root{--bar:58px;--padding:22px}
  #rail{display:none}
  #hide-rail{display:inline-flex;margin-left:8px}
  .rail-head b{margin-right:auto}
  .bar{padding:0 14px}
  .brand,:root.collapsed .brand{width:auto;padding:0;box-shadow:none}
  .brand b,.brand img{display:none}
  .item-title{margin-left:3px}
  .tools{padding-bottom:20px}
}
@media(max-width:720px){
  :root{--padding:16px;--bar:54px}
  h1{font-size:14px}
  .bar{gap:3px;padding-inline:10px}
  #media-info,.divider,#copy-link span{display:none}
  #copy-link{margin-left:0;background:transparent;border:0;box-shadow:none;width:32px;color:var(--muted)}
  #copy-link .glyph{width:18px;height:18px}
  .bar .tool{width:30px}
  #prototype-tools{gap:0;min-width:0}
  .item-title{gap:9px}
  #media-info{font-size:11px}
  .item-head{padding-top:19px;row-gap:8px;column-gap:6px}
  #note,#gap{font-size:13px}
  .desk{margin-top:3px;margin-bottom:8px;min-height:200px}
  .desk:has(#views:not([hidden])[data-count="2"]){min-height:355px}
  .desk:has(#views:not([hidden])[data-count="3"]){min-height:540px}
  #views{grid-auto-flow:row;grid-template-rows:none;grid-auto-rows:minmax(0,1fr);grid-template-columns:minmax(0,1fr);gap:10px}
  #views figcaption,.split-title{min-height:32px;padding-bottom:4px}
  .tools{padding:9px 9px 15px;width:100%;gap:8px}
  .dock{scrollbar-width:none;padding:5px;gap:3px;border-radius:14px}
  #modes button,.secondary button{padding-inline:8px;height:33px}
  .dock{flex-wrap:wrap;justify-content:center}
  #modes button,.secondary button{font-size:12px}
  #modes button span{max-width:18vw}
  .secondary{max-width:100%;overflow-x:auto}
  #modes:not([hidden])~.secondary:not(:empty){justify-content:safe center;width:100%;border-top:1px solid var(--hairline);padding-top:4px}
  #modes:not([hidden])~.secondary::before{display:none}
  #player{width:min(540px,100%);padding:7px 9px}
  #marks{width:100%;justify-content:safe center;gap:1px}
  #marks button{padding:4px 8px}
  .transport{gap:1px}
  .transport .tool{width:28px}
  .timeline{margin:0 2px}
  .art{border-radius:10px}
  #strip #entries a{width:90px}
}
@media(max-width:365px){
  .bar{padding-inline:7px;gap:0}
  .bar .tool{width:29px}
  .item-title #media-info,.transport #replay{display:none}
  .transport span{font-size:10px;min-width:36px}
  #modes button,.secondary button{padding-inline:6px}
  #modes button .glyph:first-child{display:none}
}
@media(max-height:640px){
  :root{--bar:51px}
  .item-head{padding-top:14px;row-gap:5px}

  .desk{margin-block:0}
  .tools{padding-block:8px 10px}
  .rail-head{padding-block:13px 6px}
}
@media(prefers-reduced-motion:no-preference){
  .segment:before{transition:transform var(--motion-glide) var(--ease-glide),width var(--motion-glide) var(--ease-glide)}
  .bar button,.tools button,nav button,.pill,#entries a,.enlarge{transition:transform var(--motion-fast) var(--ease-standard),background-color var(--motion-fast) var(--ease-standard),color var(--motion-fast) var(--ease-standard),box-shadow var(--motion-fast) var(--ease-standard)}
  #reset:hover .glyph{transform:rotate(-42deg)}
  .bar .glyph,.primary .glyph,.split-handle .glyph,#entries .thumb,.open-image .glyph,#player .glyph,#reset .glyph{transition:transform var(--motion-glide) var(--ease-glide),opacity var(--motion-fast) var(--ease-standard)}
  button:not(.open-image):active:not(:disabled){transform:scale(.955)}
  .primary:hover .glyph{transform:translate(-1px,-1px) rotate(-8deg)}
  #settings:is(:hover,[aria-expanded=true]) .glyph{transform:rotate(18deg) scale(1.1)}
  .mini,.appearances .glyph,.options button span,.options button span:before{transition:transform var(--motion-glide) var(--ease-glide),opacity var(--motion-fast) var(--ease-standard),background-color var(--motion-fast) var(--ease-standard)}
  .appearances button:hover .mini{transform:translateY(-2px)}
  .appearances button:active .mini{transform:scale(.94)}
  .options button:active span:before{scale:.85}
  #preferences:popover-open,#export-options:popover-open{animation:adg-menu var(--motion-glide) var(--ease-glide)}
  @keyframes adg-menu{from{opacity:0;transform:translateY(-5px) scale(.96)}}
  #replay:hover .glyph{transform:rotate(-35deg)}
  #entries a:hover .thumb{transform:translateY(-1px)}
  #entries a:active .thumb{transform:scale(.94)}
  .art:has(.ready),#guide[open],#feedback:not([hidden]){animation:adg-arrive var(--motion-glide) var(--ease-glide)}
  #drawer[open]{animation:adg-drawer var(--motion-glide) var(--ease-glide)}
  .moving-rail #rail,.moving-rail .brand{transition:width var(--motion-glide) var(--ease-glide)}
  @keyframes adg-arrive{from{opacity:0;translate:0 4px}}
  @keyframes adg-drawer{from{translate:-100% 0}}
}
`;
