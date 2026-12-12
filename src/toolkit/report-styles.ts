import { readFileSync } from 'node:fs';
import { cardActionStyles, controlStyles } from './review-controls.ts';
import { parseTokens } from './tokens.ts';

const tokens = readFileSync(new URL('../../public/tokens.css', import.meta.url), 'utf8');
const { light, dark } = parseTokens(tokens);
const mark = readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'base64');
export const reportMark = `<img class="report-mark" src="data:image/svg+xml;base64,${mark}" alt="ADG" width="30" height="30">`;

export const reportStyles = `
  ${tokens}
  ${controlStyles}
  ${cardActionStyles}
  :root{color-scheme:light;--page:var(--surface-section);--panel:var(--surface);--top:var(--surface);--group:var(--surface-sunken);
    --line:var(--hairline,var(--border));--ink:var(--text);--muted:var(--text-secondary);--nav-tint:var(--iris-soft,var(--group));
    --light-well:color-mix(in srgb,${light.get('--review-well')} 97%,${light.get('--text')});--dark-well:${dark.get('--review-well')};--well:var(--light-well);
    --positive:#237352;--warning:#995021;--report-gap:clamp(12px,1.25vw,20px);--card-gutter:14px}
  :root[data-theme="dark"]{color-scheme:dark;--well:var(--dark-well);--page:var(--canvas);--positive:#87d2ae;--warning:#f5b68f}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0;background:var(--page);color:var(--ink);font:var(--text-body)/1.5 var(--font-ui);-webkit-font-smoothing:antialiased}
  h1,h2,h3,h4,p,ul,figure{margin:0}
  a{color:inherit;text-decoration:none}
  a:hover{color:var(--iris)}
  button,a{touch-action:manipulation}
  code{font:var(--text-meta)/1.5 var(--font-mono)}
  :focus-visible{outline:2px solid var(--iris);outline-offset:2px}
  .shell{max-width:1680px;margin-inline:auto;padding-inline:clamp(16px,3.25vw,54px)}
  .masthead{background:var(--glass,var(--panel));box-shadow:0 1px 0 var(--line)}
  .masthead-inner{min-height:64px;padding-block:10px;display:flex;align-items:center;gap:18px}
  .identity{display:flex;align-items:center;min-width:0;gap:10px;margin-right:auto}
  .report-mark{flex:none}
  h1{min-width:0;font-size:18px;letter-spacing:-.025em;line-height:1.3;font-weight:660;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .identity>span{flex:none;color:var(--muted);line-height:1.2;font-weight:500}
  .identity>span::before{content:"";display:inline-block;width:1px;height:13px;margin-right:10px;background:var(--line);vertical-align:-2px;transform:rotate(15deg)}
  .masthead-actions,.revisions{display:flex;align-items:center;gap:12px;flex:none}
  .revisions{flex:0 1 auto;flex-wrap:wrap;justify-content:end;min-width:0;gap:9px;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  .revisions code{font-size:11px}
  .revision-arrow{color:var(--iris);font-size:14px}
  .layout{padding-block:clamp(20px,2.4vw,38px) 72px}
  main{display:grid;grid-template-columns:minmax(0,1fr);gap:32px;min-width:0;overflow-wrap:anywhere}
  .frame-card,.scene-card{min-width:0;overflow:hidden;background:var(--panel);border-radius:var(--radius-dialog);
    box-shadow:0 0 0 1px color-mix(in srgb,var(--line) 52%,transparent),var(--shadow-lift)}
  :is(.frame-card,.scene-card):target{outline:2px solid var(--iris);outline-offset:3px}
  .card-head{padding:10px calc(var(--card-gutter) + 2px);min-height:46px;display:flex;align-items:center;gap:10px}
  .card-head :is(h2,h3,h4){flex:1;min-width:0}
  .card-head h2,.origin strong{font-size:15px;line-height:1.35;font-weight:620;letter-spacing:-.012em}
  .card-head h2 a svg,.origin strong svg,#zoom-title a svg{vertical-align:-2px;margin-inline-start:4px;color:var(--iris)}
  .panes,.images{display:grid;grid-template-columns:repeat(var(--panes),minmax(0,1fr));gap:12px;padding:0 var(--card-gutter) var(--card-gutter)}
  figure{min-width:0}
  figcaption{display:flex;gap:4px 8px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:12px;
    font-weight:550;padding:0 2px 6px;min-height:30px}
  figcaption small{font-size:11px;font-weight:450;font-variant-numeric:tabular-nums}
  .stage{isolation:isolate;position:relative;display:grid;place-items:center;overflow:hidden;border-radius:var(--radius-field);background:var(--well)}
  .plane{position:relative;width:var(--plane-width);height:var(--plane-height);overflow:clip}
  .plane>img{display:block;width:100%;height:100%;object-fit:contain;object-position:top left}
  .failures{padding:16px 18px;background:color-mix(in srgb,var(--danger) 6%,var(--panel));border-radius:var(--radius-panel)}
  .failures :is(h2,h3){color:var(--danger);font-size:16px;margin-bottom:6px}
  @media(max-width:900px){
    .masthead-inner{flex-wrap:wrap;gap:8px 14px}
    .identity{flex:1}
    .revisions{order:3;flex-basis:100%;justify-content:start;gap:5px}
    .identity>span{display:none}
  }
  @media(max-width:680px){
    :root{--card-gutter:10px}
    .masthead-inner{min-height:56px}
    .identity{gap:6px}
    .report-mark{width:25px;height:25px}
    h1{font-size:16px}
    .masthead-actions{gap:6px}
    .panes,.images{grid-template-columns:minmax(0,1fr)}
    .card-head{flex-wrap:wrap;gap:6px}
    .card-head :is(h2,h3,h4){flex-basis:100%}
    main{gap:24px}
  }
  @media(hover:none) and (max-width:680px){
    .card-head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px}
    .card-head .card-actions{grid-column:2;grid-row:1}
    .card-head .card-meta{grid-column:1/-1}
    .card-head .enlarge,.pane-actions .enlarge{width:32px;min-height:32px}
  }
`;

// Keep report tokens out of the consumer's shadow tree, including its own var() fallbacks.
export const isolateSpecimen = `.specimen{${[...light.keys()].map(name => name + ':initial').join(';')}}`;
