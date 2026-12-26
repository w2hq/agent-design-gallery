#!/usr/bin/env node
import path from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { archFiles, listSources } from './toolkit/project.ts';
import { VERSION, loadConfig, discoverRoot } from './toolkit/config.ts';
import { CliError, createOutput, withHumanOutput, type ArgumentValues } from './cli-output.ts';

const commands = [
  'scene',
  'comments',
  'open',
  'link',
  'serve',
  'root',
  'service',
  'skill',
  'migrate',
  'init',
  'types',
  'check',
  'render',
  'compare',
  'diff',
  'review',
  'gallery',
  'owner',
  'impact',
  'inspect',
  'measure',
  'sculta',
  'motion',
];
const targetOptions =
  '[--asset=<path> [--frame=<name>] | --group=<name> | --layer=<name> | --tokens] [--mode=query|path] [--base=<rev>]';
const usage: Record<string, string> = {
  gallery:
    'list [--thumbnails] | export <sha256> | submit <sha256> --project=<slug> --stdin --confirm [--state-dir=<aal-state>] | (status | connect --port=<port> --confirm | disconnect --confirm) [--state-dir=<adg-state>] [--json]',
  measure:
    '(--prototype=<file.html> [--viewport=<w>x<h>] | <source> --frame=<name> | --scene=<id>) --a=<css> --b=<css> [--a-hide=<css>] [--b-hide=<css>] [--shift=<dx,dy>... | --sweep=<dx,dy,count> [--expand]] [--threshold=32] [--expect=<fingerprint>] [--theme=system|light|dark] [--json]',
  sculta:
    '<file.sculta> --out-dir=<dir> [--view=quad|front|back|right|left|top|iso] [--size=512] [--bin=<path>] [--force] [--json]',
  scene:
    'list|check|render [id...] [--record] [--layer=<category>] [--file=<project-path>] [--theme=both|light|dark|system] [--out-dir=<path>] [--json]',
  comments:
    '[migrate [--apply] | [list] [--status=open|resolved|all] [--source=<path>] [--frame=<name>] | read <n> | reply <n> --author=<name> --message=<text> | resolve <n> --author=<name> [--message=<text>]] [--state-dir=<path>] [--json]',
  open: `[directory] [--port=<n>] [--no-open] [--state-dir=<path>] ${targetOptions}`,
  link: `<viewer-url> [--comment=<n> | ${targetOptions}]`,
  serve: '[--port=4310] [--state-dir=<path>] [--print-key | --rotate-key]',
  service: 'install|uninstall|status|logs|migrate [--state-dir=<path>] [--port=4310] [--public-origin=<origin>]',
  skill:
    '[list | path [name] | install (--target=codex|claude-code|antigravity|cursor|agents | --dir=<path>) [name...]] [--json]',
  root: 'add <dir> [--depth=2] | remove <dir> | list | scan [dir] [--state-dir=<path>]',
  motion: '[--css | --coverage [--json] | --json]',
  migrate: '[project]',
  init: '',
  types: '[--json]',
  check:
    '[source...] [--transitions] [--read-only] [--inventory] [--source-only] [--motion-only] [--motion-details] [--impacted --base=<rev> [--frame=<name>] [--theme=both|light|dark|system] [--state-dir=<path>] [--explain]]',
  render:
    '[--scenes | source...] [--frame=<name>] [--theme=system|light|dark|both] [--scale=2] [--out-dir=<path>] [--json] [--base=<rev>] [--impacted [--state-dir=<path>] [--explain]]',
  compare:
    '<source> --frame=<name>... [--fixture=<name>] [--region=<name> | --selector=<css> | --page] [--origin="<x> <y>"] [--click=<name>...] [--viewport=<w>x<h>] [--out-dir=<dir>] [--no-screenshots] | [source...] --all [--out-dir=<dir>] [--no-screenshots] | [source...] --impacted --base=<rev> [--frame=<name>...] [--out-dir=<dir>] [--no-screenshots] [--state-dir=<path>] [--explain]',
  diff: '[source...] --base=<rev> [--frame=<name>] [--theme=both|light|dark|system] [--scale=2] [--out-dir=<path>] [--json] [--impacted [--state-dir=<path>] [--explain]]',
  review:
    '--prototype=<file.html>... [--label=<name>...] [--title=<text>] [--viewport=<w>x<h>] [--scale=1|2] [--mode=screenshot|prototype] [--local | --out=<file.html>] [--theme=light|dark|system] [--json] | --recent [--local] [--json] | --read=<report.html|hub-url> [--item=<id>] [--pixels=<x,y,width,height[,threshold]>... [--out-dir=<folder>] | [--blind] --out-dir=<folder>] [--json] | --task=<file.json> [--mode=screenshot|prototype] [--local | --out=<file.html>] [--theme=light|dark|system] [--json] | [--scene=<id>... | --scenes] [source[#frame]...] (--base=<rev> [--head=<rev>] | --commit=<rev>... | [--frame=<name>...] [--group=<name>...] [--layer=<name>...] [--kind=<screen|specimen|host>...] [--exempt] [--proposed]) [--title=<text>] [--format=html|png|embed] [--target=codex|antigravity] [--theme=both|system|light|dark] [--out=<file>] [--viewer-url=<project-url>] [--no-difference] [--max-frames=<n>] [--scale=<n>] [--exact] [--json]',
  owner:
    '[--transitions] (--transition=<id> | --file=<path|directory|glob> [--line=<n>] [--symbol=<name>] | --text=<text> [--contains] [--locale=<tag>] | --color=<css> | --token=<name> | --part=<source>[#<Export>]) [--theme=both|light|dark|system] [--state-dir=<path>] [--json]',
  inspect:
    '[--transition=<id> [--explain] | <source> --frame=<name> --transitions] [source] [--frame=<name>] [--theme=both|light|dark|system] [--part=<source>#<Export> | --element=<id> | --text=<text> [--contains]] [--depth=<n|all>] [--fields=<groups>] [--wrappers=semantic|all] [--expand] [--state-dir=<path>] [--json]',
  impact:
    '[--transitions] (--source=<path>... [--part=<name>] | --token=<name>... | --file=<path|directory|glob> [--line=<n>] [--symbol=<name>] | --base=<rev> [--head=<rev>]) [--theme=both|light|dark|system] [--explain] [--state-dir=<path>] [--json]',
};
const details: Record<string, string> = {
  gallery:
    'Run list and export in the ADG project root without a browser or AAL. List folds revisions like review --recent and omits covers by default. Add --thumbnails for image data URLs. Export verifies the full lowercase SHA-256, including older revisions, and includes only static images and recordings. An interactive-only side adds a gap if another side is visible. Otherwise recapture with --scale=1.\n\n' +
    'Submit shares the review with testers in the bound AAL project. Pipe JSON with version and optional title, focus and assignee. Only submit uses --state-dir for AAL. No Hub connection is required.\n\n' +
    'Status reads enabled, port, publicOrigin and registered projects (slug and local path). Keep paths local. Connect enables guest forwarding to local AAL (1024–65535) and the local Hub owner link. Disconnect disables both (default). Refresh the Review to see changes. Remote owners get a CLI hint in settings. These three commands use ADG --state-dir. All writes require --confirm.',
  measure:
    'Measure two separate, uniquely selected elements at 1×. Use a trusted self-contained HTML prototype, a TSX frame or a scene. Optionally hide details per mask. Try integer translations of B without editing the page. A sweep tests successive multiples of one step (up to 64). It returns endpoints and relation or clipping changes. Use --expand for every step. Check limitations, then render the actual edit. --expect compares an earlier pair fingerprint.',
  sculta:
    'Run the optional external Sculta CLI on a trusted local script. Export all named parts together as a PNG preview (128–2048 px), GLB model and SVG drawing. Inspect diagnostics for geometry warnings. Pass --force to replace existing files. No ADG project or automatic tool installation required.',
  types: 'Regenerate design/.adg TypeScript declarations without creating starter files or opening Chromium.',
  scene:
    'List project-owned scene declarations without starting a server, or validate and capture the real application in isolated browser contexts. Use render --record for normal-motion WebM alongside PNG. Check defaults to both themes and render defaults to the system theme. Failed captures are reported by scene and stage with exit 2.',
  motion:
    'Export project motion tokens, raw spring parameters and ambient duration ranges. --css emits a token stylesheet with generated linear() springs. --coverage audits motion adoption without building frames. Exit 0 clean, 1 findings, 2 invalid or incomplete.',
  comments:
    'List, read, reply to or resolve project comments. migrate previews frame-to-scene changes by default. --apply backs up the store and applies mapped changes, retaining element threads for manual remapping.',
  migrate:
    'Rename a project configuration and runtime imports, update editor paths and ignore entries, remove old generated files and regenerate declarations. Refuses mixed config names; safe to run again.',
  serve:
    'Run the resident multi-project hub on 127.0.0.1. Projects build on viewer access and idle viewers stop after five minutes. --print-key prints the key and exits; --rotate-key rotates the running hub key and exits. Forwarded data requests require a header or query key; direct-local requests are exempt.',
  service:
    'Manage the macOS resident hub LaunchAgent. install creates or updates it with RunAtLoad and KeepAlive, recording absolute Node/CLI paths. --port and --public-origin apply only to install. Set --public-origin to an HTTP(S) origin for public comment links. Reinstalling keeps the port, state directory and public origin unless specified. status prints JSON; logs prints the last 200 lines per log. Uninstall retains state and logs. migrate moves old hub state and replaces its LaunchAgent, then lists other agents referencing the old state path. --state-dir selects the migration destination. Other platforms are unsupported.',
  skill:
    'List, locate or install bundled ADG agent skills (adg-setup, adg-design). Runs without a project configuration. Use --target=codex|claude-code|antigravity|cursor|agents for a standard user skills directory, or --dir=<path> for a custom or project-local directory.',
  root: 'Manage registered scan roots. add scans immediately. scan rescans registered roots only; depth is 0 through 3. Hidden directories, node_modules and Git worktrees are skipped.',
  open: 'Browse scenes, TSX designs and Mermaid diagrams in a standalone viewer on a random port.',
  init: 'Create design sources, tokens and editor configuration without overwriting files.',
  link: 'Print a clean ADG preview URL. --comment=<n> opens a comment thread. --base=<rev> enables Git overlays for architecture diagrams. Query mode isolates a target. Path mode locates it in the design hierarchy.',
  check:
    'Whole-project checks with a sceneProvider append data.sceneChecks for both themes. Any failed capture makes the check incomplete. Check import direction and every selected frame in both themes. Whole-project checks also run configured source hygiene. --source-only runs just source hygiene without writing files or opening Chromium. --read-only skips generated types and build files. --inventory includes authored source usage, bindings, support files and cleanup candidates in a read-only full check. --impacted --base=<rev> evaluates scheduled current rows; proven rows remain not_checked with partial coverage.',
  render:
    'Use --scenes to capture scene PNGs at their declared viewports. Mixed projects render design sources by default. Render selected frames as PNG. Defaults to the system theme at 2× (current macOS appearance, otherwise light; pass --theme=both for both themes) and reports the resolved themes. --impacted --base=<rev> captures scheduled plain current frames and reports deletions, with operation-local proofs for skipped rows. Ordinary architecture --base produces proposal overlays; --impacted never does. --json prints completed captures and impact coverage, including zero-job runs.',
  compare:
    'Compare fixture text positions. Review attention and independent controlChecks on both sides, even with --no-screenshots. Flags override Frame fixture and capture. --all writes a summary for every fixture frame.',
  diff: 'Compare the Git base and working-tree source/frame union. Existing frames require exact pixels and CSS/device size; added Frame parent declarations enable structural part evidence under diff.thresholds. Defaults to both themes at 2× and <configured output>/diff, overwriting previous diff artifacts and writing a self-contained index.html review page, before/after/difference PNGs and report.json. --impacted also writes review-sheet.png with up to 12 image cards at 2× plus lists of removed and moved frames. The sheet uses the explicit single theme or system appearance. --theme=system resolves the current macOS appearance, otherwise light. --impacted captures only scheduled rows (both themes when either theme of a frame is impacted); unqualified both-theme runs count fresh proofs toward full coverage. Required parents/support always capture. A structural batch requires all existing frames in both themes; source/frame/theme restrictions report partial coverage. Exit 0 identical/structural, 1 changed, 2 incomplete.',
  review:
    'Use PNG or static WebP images in --task. Inspect transparency bounds and clearance with --read and --pixels. Use --prototype once per trusted, self-contained HTML file to create a clickable review with PNG previews at 1440x900 or --viewport. Prototype reviews start live with small thumbnails. Export the current state as PNG in the viewer. Use --mode=screenshot for saved PNGs (normally 2x), or --scale=1|2 to retain PNG evidence at a specific density. Override page titles with one --label per prototype, in order. Add --local for an unregistered folder. New captures report control geometry, possible lettering and artwork defects and page error counts in controlChecks with --json. Review findings before handoff. Use --recent to find the latest task reviews in this project, including paths, digests and proposal IDs. Use --read with a saved report or a keyless link from this Hub, including #item and a shared position. Add --out-dir to export local evidence and samples. For a blind review use --blind with --out-dir to export only neutrally named PNGs. To inspect rendered spacing, repeat --pixels=x,y,width,height in original PNG coordinates. Append a contrast threshold (1-255, default 64) as a fifth value for faint marks. Add --out-dir for close-ups. Use --task for a scoped review of local media, loopback captures, standalone HTML and scenes. Pin a selected design by its review SHA-256. For an unregistered directory, --task with --local stores a loopback-only review under the Hub state directory. Find it with --recent --local. Use --scenes or repeatable --scene=<id> for offline scene HTML. Mixed projects review design sources by default. Generate one review of a Git base against the working tree, a target --head=<rev> commit, one or more --commit=<rev> commits (each compared against its first parent and grouped into one review), or a selected frame set without a Git diff (positional source[#frame] targets, --frame, --group, --layer, --kind, --exempt, or --proposed). Defaults to interactive HTML, the system theme and <configured output>/review.html, with a live Light/Dark preview toggle. Use --title=<text> to label a review batch. Use --no-difference with --format=html on Git diffs to omit pixel-difference PNGs and keep only live Before/After code previews. Git diff HTML previews at most 16 prioritized frames and lists the rest by name; selection HTML previews every selected frame by default; --max-frames=<n> changes the limit and 0 previews every frame. Use --format=embed for compact inline review and --target=codex for a chat fragment (review-codex-embed.html) or --target=antigravity for a complete document (review-embed.html). An explicit target overrides ADG_EMBED_TARGET; an undeclared target defaults to antigravity. Use --format=png for a static review.png. --out must match the selected format. Git diff mode uses structural prefiltering with pixel comparison for the remaining frames (live-only hybrid reviews default to 1× ordinary captures; --exact forces pixel comparison for every scheduled frame). Use --scale to override capture scale. A registered hub supplies HTML frame links, or set --viewer-url. Exit 0 when written, including changes, or 2 for incomplete generation.',
  owner:
    'Find owning design sources, parts, frames and tokens from an implementation path, rendered text, absolute CSS color or token name. Paths resolve from the project root; quote globs. --part reverses the lookup from a design source or source#Export to implementation bindings with resolved files and symbol regions. --line returns the containing export/anchor region, including unmapped exports; non-exported helpers belong to the preceding export. Text is NFC/whitespace normalized and exact unless --contains; --locale filters exact Frame locale tags without translation. Colors use 8-bit sRGB RGBA equality. Owner evidence is scoped to the query: mappings for files, text runs for text, computed paint for colors and authored references for tokens. Text authoredIn lists literal-search copy candidates; escaped or concatenated strings may be missed. Color evidence may include compact same-element/property references. Defaults to both themes. Broad color/token JSON can be around 100 KB; read owners first and narrow with --theme. Empty, stale and ambiguous results exit 0; invalid/incomplete requests exit 2.',
  inspect:
    'Read TSX frame structure, text, CSS-pixel boxes, computed styles and token-reference evidence. Without a unique frame, return a catalog. Default: both themes, all fields, full depth. Field groups: structure,layout,typography,color,text. Shared styles, semantic wrappers, repeated subtrees and a sparse dark delta keep the default compact. --expand reconstructs ordinary element records for both themes. No consumer application or viewer is started. Exit 0 completed observation, 2 invalid/incomplete.',
  impact:
    'Query direct/transitive candidates from sources, named parts, tokens or implementation mappings, or compare exact Git endpoints. --base includes staged, unstaged and untracked working files; --head selects another exact commit. Hypothetical selectors cannot prove skips; token candidates assume unchanged Tailwind classification. Git mode validates both endpoint source sets and compares eligible materialized inputs, reusing deterministic builds. Closure or occurrence absence never proves safety. Groups merge equal theme and same-source frame records; noncandidate proofs remain counts. --explain samples witnesses/digests without splitting groups. No browser launch. Render/check/diff --impacted compute their own operation-local proofs. Exit 0 completed, including empty/stale mappings; 2 invalid/incomplete.',
};
const helpExamples: Record<string, string | undefined> = {
  gallery:
    'adg gallery list --json\nadg gallery list --thumbnails --json\nadg gallery export "$sha256" --json\nprintf \'%s\\n\' \'{"version":"4.4.1"}\' | adg gallery submit "$sha256" --project=client --stdin --confirm --json\nadg gallery status --json\nadg gallery connect --port=4320 --confirm --json\nadg gallery disconnect --confirm --json',
  measure:
    'adg measure --prototype=poster.html --a=".title" --b=".sticker" --sweep=1,0,32 --json\nadg measure components/card.tsx --frame=default --a=".icon" --b=".label" --shift=2,0 --json',
  sculta: 'adg sculta art/case.sculta --view=iso --out-dir=previews --json',
  skill:
    'adg skill list --json\nadg skill path adg-setup --json\nadg skill install --target=codex --json\nadg skill install --dir=.agents/skills --json',
  impact:
    'adg impact --source=design/components/badge.tsx --part=Badge --json\nadg impact --token=--accent --json\nadg impact --base=HEAD --json',
  render: 'adg render --impacted --base=HEAD --json\nadg render arch/catalog.mmd --base=HEAD --json',
  check: 'adg check --impacted --base=HEAD --read-only --json\nadg check --read-only --json',
  compare:
    'adg compare --impacted --base=HEAD --json\nadg compare surfaces/demo --all --json\nadg compare surfaces/demo --frame=default --json',
  diff: 'adg diff --base=HEAD --impacted --json',
  review:
    'adg review --prototype=a.html --prototype=b.html --local --json\nadg review --recent --json\nadg review --read=report.html --item=code --out-dir=evidence --json\nadg review --read=report.html --blind --out-dir=images --json\nadg review --read=report.html --item=code --pixels=200,30,80,24 --json\nadg review --task=task.json --json\nadg review --base=HEAD --json\nadg review --base=HEAD~3 --head=HEAD --no-difference --json\nadg review --commit=HEAD~1 --commit=HEAD --no-difference --json\nadg review --kind=specimen --json\nadg review --kind=host --json\nadg review --exempt --json\nadg review surfaces/app-shell.tsx#shell-windows surfaces/nas-client.tsx#conversation --title="Batch 1" --json\nadg review --group=Plugins --proposed --json\nadg review --base=HEAD --format=embed --target=antigravity --json\nadg review --base=HEAD --format=png --json',
};
function help(command?: string) {
  if (command)
    return `Usage: adg ${command} ${usage[command]}\n\n${details[command]}${helpExamples[command] ? `\n\nExamples:\n${helpExamples[command]}` : ''}\n\n-h, --help  Show help\nExit codes: 0 success, 1 check/compare/diff problems, 2 usage/configuration/environment error.`;
  return `Usage: adg [open] [directory] [options]\n\n${commands.map(name => `  adg ${name} ${usage[name]}`).join('\n')}\n\nAny first argument that is not a command opens a directory. Use adg open check for a directory named check.\nRun adg <command> --help for details. -v, --version prints the installed version.`;
}
const locators = ['asset', 'frame', 'group', 'layer', 'mode', 'base'] as const;
const strings = {
  gallery: ['project', 'state-dir', 'port'],
  measure: ['a', 'b', 'a-hide', 'b-hide', 'threshold', 'expect', 'frame', 'viewport', 'theme', 'sweep'],
  sculta: ['out-dir', 'view', 'size', 'bin'],
  scene: ['theme', 'out-dir', 'file', 'layer'],
  comments: ['status', 'source', 'frame', 'author', 'message', 'state-dir'],
  open: ['port', 'state-dir', ...locators],
  link: [...locators, 'comment'],
  serve: ['port', 'state-dir'],
  root: ['depth', 'state-dir'],
  service: ['port', 'state-dir', 'public-origin'],
  skill: ['target', 'dir'],
  check: ['base', 'frame', 'theme', 'state-dir'],
  render: ['scale', 'frame', 'theme', 'out-dir', 'base', 'state-dir'],
  diff: ['base', 'frame', 'theme', 'scale', 'out-dir', 'state-dir'],
  compare: ['frame', 'fixture', 'region', 'selector', 'viewport', 'origin', 'base', 'state-dir', 'out-dir'],
  owner: ['transition', 'file', 'text', 'color', 'token', 'part', 'line', 'symbol', 'locale', 'theme', 'state-dir'],
  impact: ['source', 'part', 'token', 'file', 'line', 'symbol', 'base', 'head', 'theme', 'state-dir'],
  inspect: ['transition', 'frame', 'theme', 'part', 'element', 'text', 'depth', 'fields', 'wrappers', 'state-dir'],
} as const;
const reviewStrings = [
  'mode',
  'task',
  'viewport',
  'read',
  'item',
  'out-dir',
  'base',
  'head',
  'format',
  'target',
  'theme',
  'out',
  'viewer-url',
  'max-frames',
  'scale',
  'title',
] as const;
const reviewLists = ['prototype', 'label', 'pixels', 'scene', 'commit', 'frame', 'group', 'layer', 'kind'] as const;
type ReviewList = (typeof reviewLists)[number];
type MixedString = 'source' | 'token' | 'frame' | 'group' | 'layer';
type StringOption = (typeof strings)[keyof typeof strings][number] | (typeof reviewStrings)[number];
type CliValues = ArgumentValues &
  Partial<Record<Exclude<StringOption, MixedString>, string>> &
  Partial<Record<MixedString, string | string[]>> &
  Partial<Record<Exclude<ReviewList, MixedString> | 'click', string[]>> & {
    json?: boolean;
    blind?: boolean;
    apply?: boolean;
    tokens?: boolean;
    'no-open'?: boolean;
  };

type Output = ReturnType<typeof createOutput>;
type ServiceOptions = Parameters<typeof import('./service.ts').service>[2];
type SkillOptions = Parameters<typeof import('./skill.ts').runSkill>[3];
type OpenOptions = Parameters<typeof import('./open.ts').open>[2];
type HubOptions = Parameters<typeof import('./hub.ts').startHub>[0];
type ForegroundStart = Parameters<typeof import('./lifecycle.ts').runForeground>[1];

interface MainOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  exit?: (code: number) => void;
  serviceOptions?: ServiceOptions;
  skillOptions?: SkillOptions;
  openOptions?: OpenOptions;
  hubOptions?: HubOptions;
  signals?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
  stdoutEvents?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
}

function parseCli(args: string[], env = process.env) {
  let globalJson = false;
  while (args[0] === '--json') {
    globalJson = true;
    args = args.slice(1);
  }
  const explicit = commands.includes(args[0]),
    command = explicit ? args[0] : 'open';
  const options: ParseArgsOptionsConfig = {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
    json: { type: 'boolean' },
  };
  for (const name of strings[command as keyof typeof strings] ?? []) options[name] = { type: 'string' };
  if (command === 'review') {
    for (const name of reviewStrings) options[name] = { type: 'string' };
    for (const name of reviewLists) options[name] = { type: 'string', multiple: true };
    for (const name of ['recent', 'local', 'blind', 'scenes', 'exact', 'no-difference', 'exempt', 'proposed'])
      options[name] = { type: 'boolean' };
  }
  if (command === 'sculta') options.force = { type: 'boolean' };
  if (command === 'gallery') for (const name of ['stdin', 'confirm', 'thumbnails']) options[name] = { type: 'boolean' };
  if (command === 'measure') {
    options.expand = { type: 'boolean' };
    options.scene = options.prototype = { type: 'string' };
    options.shift = { type: 'string', multiple: true };
  }
  if (command === 'scene') options.record = { type: 'boolean' };
  if (command === 'render') options.scenes = { type: 'boolean' };
  if (command === 'comments') options.apply = { type: 'boolean' };
  if (command === 'serve') for (const name of ['print-key', 'rotate-key']) options[name] = { type: 'boolean' };
  if (command === 'open') options['no-open'] = { type: 'boolean' };
  if (command === 'open' || command === 'link') options.tokens = { type: 'boolean' };
  if (command === 'check')
    for (const name of ['read-only', 'source-only', 'motion-only', 'motion-details', 'inventory'])
      options[name] = { type: 'boolean' };
  if (command === 'compare') options['no-screenshots'] = { type: 'boolean' };
  if (command === 'motion') for (const name of ['css', 'coverage']) options[name] = { type: 'boolean' };
  if (['render', 'check', 'diff', 'compare'].includes(command)) {
    options.impacted = { type: 'boolean' };
    options.explain = { type: 'boolean' };
  }
  if (command === 'owner' || command === 'inspect') options.contains = { type: 'boolean' };
  if (['inspect', 'owner', 'impact', 'check'].includes(command)) options.transitions = { type: 'boolean' };
  if (command === 'inspect') options.explain = { type: 'boolean' };
  if (command === 'inspect') options.expand = { type: 'boolean' };
  if (command === 'impact') {
    options.explain = { type: 'boolean' };
    for (const name of ['source', 'token']) options[name].multiple = true;
  }
  if (command === 'compare') {
    options.all = { type: 'boolean' };
    options.page = { type: 'boolean' };
    options.frame = { type: 'string', multiple: true };
  }
  if (command === 'compare') options.click = { type: 'string', multiple: true };
  let parsed;
  try {
    parsed = parseArgs({
      args: explicit ? args.slice(1) : args,
      options,
      allowPositionals: true,
      tokens: ['owner', 'impact', 'inspect', 'measure', 'sculta', 'gallery'].includes(command),
    });
  } catch (error) {
    throw new CliError('USAGE_INVALID', `${(error as Error).message}; run adg ${command} --help`);
  }
  const { positionals } = parsed;
  const values = parsed.values as CliValues;
  if (globalJson) values.json = true;
  if (!values.help && !values.version) {
    if (command === 'scene') {
      const [action, ...ids] = positionals;
      if (
        !['list', 'check', 'render'].includes(action) ||
        ids.some(id => !id.trim()) ||
        (values.layer !== undefined && !/^[a-z][a-z0-9_-]{0,31}$/.test(values.layer as string)) ||
        (values.theme !== undefined && !['both', 'light', 'dark', 'system'].includes(values.theme)) ||
        ((values['out-dir'] !== undefined || values.record) && action !== 'render') ||
        (action === 'list' && values.theme !== undefined)
      )
        throw new CliError('USAGE_INVALID', 'Choose scene list, check or render; run adg scene --help.');
    }
    if (command === 'motion' && (positionals.length || (values.css && (values.json || values.coverage))))
      throw new CliError('USAGE_INVALID', 'Choose --css, --json, or --coverage [--json].');
    if (
      command === 'check' &&
      ((values['motion-only'] && (positionals.length || values.impacted || values.transitions)) ||
        (values['motion-details'] && (positionals.length || values.impacted)))
    )
      throw new CliError('USAGE_INVALID', 'Motion inventory flags apply to a whole-project check.');
    if (command === 'check' && values.inventory) {
      if (positionals.length || values.impacted || values['source-only'] || values['motion-only'])
        throw new CliError('USAGE_INVALID', '--inventory requires a whole-project design check.');
      values['read-only'] = true;
    }
    if (
      command === 'check' &&
      values['source-only'] &&
      (positionals.length || values.impacted || values.transitions || values['motion-only'] || values['motion-details'])
    )
      throw new CliError(
        'USAGE_INVALID',
        '--source-only requires a whole-project check without design or motion flags.',
      );
    if (
      command === 'render' &&
      values.scenes &&
      (positionals.length ||
        ['frame', 'scale', 'base', 'impacted', 'state-dir', 'explain'].some(key => values[key] !== undefined))
    )
      throw new CliError('USAGE_INVALID', 'Use render --scenes with optional --theme and --out-dir.');
    if (command === 'review' && values.local && !(values.recent || values.task || values.prototype))
      throw new CliError('USAGE_INVALID', 'Use --local with review --prototype, --task or --recent.');
    if (
      command === 'review' &&
      values.label &&
      (values.label.length !== values.prototype?.length || values.label.some(s => !s.trim()))
    )
      throw new CliError('USAGE_INVALID', 'Supply one nonempty --label per --prototype, in order.');
    if (
      command === 'review' &&
      values.mode !== undefined &&
      (!(values.prototype || values.task) || !['prototype', 'screenshot'].includes(values.mode))
    )
      throw new CliError(
        'USAGE_INVALID',
        'Use --mode=screenshot or --mode=prototype with review --prototype or --task.',
      );
    if (command === 'review' && values.prototype && values.scale !== undefined && !['1', '2'].includes(values.scale))
      throw new CliError('USAGE_INVALID', 'Use --scale=1 or --scale=2 with review --prototype.');
    if (command === 'review' && values.viewport !== undefined && !values.prototype)
      throw new CliError('USAGE_INVALID', 'Use review --viewport with --prototype.');
    if (
      command === 'review' &&
      (values.read !== undefined ||
        values.item !== undefined ||
        values['out-dir'] !== undefined ||
        values.blind ||
        values.pixels)
    ) {
      if (
        !values.read?.trim() ||
        positionals.length ||
        Object.keys(values).some(key => !['read', 'item', 'out-dir', 'pixels', 'blind', 'json'].includes(key)) ||
        (values.item !== undefined && !values.item.trim()) ||
        (values['out-dir'] !== undefined && !values['out-dir'].trim())
      )
        throw new CliError(
          'USAGE_INVALID',
          'Use review --read=<report.html|hub-url> with optional --item=<id>, --out-dir=<folder>, --pixels=<x,y,width,height> and --json.',
        );
      if (values.blind && (!values['out-dir'] || values.pixels))
        throw new CliError('USAGE_INVALID', 'Use --blind with --read and --out-dir. Run --pixels separately.');
    } else if (command === 'review' && values.recent) {
      if (positionals.length || Object.keys(values).some(key => !['recent', 'json', 'local'].includes(key)))
        throw new CliError('USAGE_INVALID', 'Use review --recent with optional --local and --json.');
    } else if (command === 'review' && (values.task !== undefined || values.prototype)) {
      const allowed = values.prototype ? ['prototype', 'label', 'title', 'viewport', 'scale'] : ['task'];
      if (
        (values.task !== undefined && !values.task.trim()) ||
        values.prototype?.some(file => !/\.html?$/i.test(file)) ||
        (values.title !== undefined && !values.title.trim()) ||
        positionals.length ||
        Object.keys(values).some(key => ![...allowed, 'mode', 'theme', 'out', 'local', 'json'].includes(key)) ||
        (values.local === true && values.out !== undefined) ||
        (values.out !== undefined && !values.out.endsWith('.html')) ||
        (values.theme !== undefined && !['light', 'dark', 'system'].includes(values.theme))
      )
        throw new CliError(
          'USAGE_INVALID',
          'Use review --task=<file.json> or repeat --prototype=<file.html> with optional --local or --out=<file.html>, --theme=system|light|dark and --json.',
        );
    } else if (command === 'review') {
      const format = values.format ?? 'html';
      const extension = format === 'png' ? '.png' : '.html';
      const commits = values.commit ?? [];
      const frames = (values.frame as string[] | undefined) ?? [];
      const groups = (values.group as string[] | undefined) ?? [];
      const layers = (values.layer as string[] | undefined) ?? [];
      const kinds = values.kind ?? [];
      const hasBase = values.base !== undefined;
      const hasHead = values.head !== undefined;
      const hasCommits = commits.length > 0;
      const hasFrameTargets = positionals.some(arg => arg.includes('#'));
      const hasSelectionFlags =
        frames.length > 0 ||
        groups.length > 0 ||
        layers.length > 0 ||
        kinds.length > 0 ||
        Boolean(values.exempt) ||
        Boolean(values.proposed) ||
        hasFrameTargets;
      const hasDiffMode = hasBase || hasHead || hasCommits;
      const hasSelectionMode = !hasDiffMode && (hasSelectionFlags || positionals.length > 0);
      const modeCount = Number(hasBase) + Number(hasCommits) + Number(hasSelectionMode);
      const modeInvalid =
        (modeCount !== 1 && !(modeCount === 0 && !positionals.length)) ||
        (hasDiffMode && hasSelectionFlags) ||
        (hasBase && !values.base!.trim()) ||
        (hasHead && (!hasBase || !values.head!.trim())) ||
        commits.some((value: string) => !value.trim()) ||
        frames.some((value: string) => !value.trim()) ||
        groups.some((value: string) => !value.trim()) ||
        layers.some((value: string) => !value.trim()) ||
        kinds.some((value: string) => !['screen', 'specimen', 'host'].includes(value)) ||
        (values.title !== undefined && !values.title.trim());
      const sceneMode = values.scenes || values.scene?.length;
      if (sceneMode) {
        if (
          positionals.length ||
          values.commit ||
          frames.length ||
          groups.length ||
          kinds.length ||
          values.exempt ||
          values.proposed ||
          values.exact ||
          values['no-difference'] ||
          values.target ||
          layers.some((layer: string) => !/^[a-z][a-z0-9_-]{0,31}$/.test(layer)) ||
          values['max-frames'] ||
          values.scale ||
          values['viewer-url'] ||
          !['html', undefined].includes(values.format) ||
          values.scene?.some((id: string) => !id.trim()) ||
          (values.head && !values.base) ||
          (values.base !== undefined && !values.base!.trim()) ||
          (values.head !== undefined && !values.head!.trim()) ||
          (values.title !== undefined && !values.title.trim()) ||
          (values.out !== undefined && !values.out.endsWith('.html')) ||
          (values.theme !== undefined && !['both', 'light', 'dark', 'system'].includes(values.theme))
        )
          throw new CliError(
            'USAGE_INVALID',
            'Use review --scene=<id>... or --scenes with optional --layer, --base, --head, --theme, --title and --out.',
          );
      }
      if (
        !sceneMode &&
        (modeInvalid ||
          !['html', 'png', 'embed'].includes(format) ||
          (values.theme !== undefined &&
            !['system', 'light', 'dark'].includes(values.theme) &&
            !(values.theme === 'both' && !positionals.length && !hasSelectionFlags && !hasCommits)) ||
          (values.out !== undefined && !values.out.toLowerCase().endsWith(extension)) ||
          values['viewer-url'] === '')
      ) {
        throw new CliError(
          'USAGE_INVALID',
          'Set --base=<rev> [--head=<rev>], --commit=<rev>..., or a frame selection (source[#frame], --frame, --group, --layer, --kind, --exempt, --proposed); choose one theme and format and match --out to the format; run adg review --help.',
        );
      }
      if (hasSelectionMode && (values.exact || values['no-difference'])) {
        throw new CliError('USAGE_INVALID', '--exact and --no-difference apply only to Git diff reviews.');
      }
      if (values.scale !== undefined && (!Number.isFinite(Number(values.scale)) || Number(values.scale) <= 0))
        throw new CliError('USAGE_INVALID', 'Invalid --scale; use a positive number.');
      if (format === 'embed') {
        values.target ??= env.ADG_EMBED_TARGET ?? 'antigravity';
        if (!['codex', 'antigravity'].includes(values.target)) {
          throw new CliError('USAGE_INVALID', 'Choose codex or antigravity for --target or ADG_EMBED_TARGET.');
        }
      } else if (values.target !== undefined) {
        throw new CliError('USAGE_INVALID', '--target requires --format=embed.');
      }
      if (values['no-difference'] && format !== 'html') {
        throw new CliError('USAGE_INVALID', '--no-difference requires --format=html.');
      }
      if (values['max-frames'] !== undefined && (format !== 'html' || !/^\d+$/.test(values['max-frames']))) {
        throw new CliError(
          'USAGE_INVALID',
          '--max-frames requires --format=html and a whole number (0 shows every frame).',
        );
      }
    }
    if (['render', 'check', 'diff', 'compare'].includes(command)) {
      if (!values.impacted && (values.explain !== undefined || values['state-dir'] !== undefined))
        throw new CliError('USAGE_INVALID', '--explain and --state-dir require --impacted --base=<rev>.');
      if (values.impacted && (typeof values.base !== 'string' || !values.base!.trim()))
        throw new CliError('USAGE_INVALID', '--impacted requires --base=<rev>.');
      if (
        command === 'check' &&
        !values.impacted &&
        ['base', 'frame', 'theme', 'state-dir', 'explain'].some(key => values[key] !== undefined)
      )
        throw new CliError('USAGE_INVALID', 'Check selection flags require --impacted --base=<rev>.');
    }
    if (['inspect', 'measure', 'sculta', 'gallery'].includes(command)) {
      const seen = new Set();
      for (const token of ('tokens' in parsed ? parsed.tokens : [])!)
        if (token.kind === 'option' && !['json', 'help', 'version'].includes(token.name)) {
          if (token.name === 'shift') continue;
          if (seen.has(token.name))
            throw new CliError('USAGE_INVALID', `Do not repeat --${token.name}; run adg ${command} --help.`);
          seen.add(token.name);
        }
    }
    if (command === 'inspect') {
      if (
        (values.transition !== undefined &&
          (positionals.length ||
            Object.keys(values).some(k => !['transition', 'json', 'theme', 'explain', 'state-dir'].includes(k)))) ||
        (values.explain && !values.transition) ||
        (values.transitions &&
          (!values.frame ||
            positionals.length !== 1 ||
            Object.keys(values).some(k => !['frame', 'transitions', 'state-dir', 'json'].includes(k))))
      )
        throw new CliError('USAGE_INVALID', 'Choose --transition=<id> or <source> --frame=<name> --transitions.');
      if (
        positionals.length > 1 ||
        strings.inspect.some(k => values[k] !== undefined && !(values[k] as string).trim()) ||
        ['part', 'element', 'text'].filter(k => values[k] !== undefined).length > 1 ||
        (values.contains !== undefined && values.text === undefined) ||
        (values.theme !== undefined && !['both', 'light', 'dark', 'system'].includes(values.theme)) ||
        (values.wrappers !== undefined && !['semantic', 'all'].includes(values.wrappers)) ||
        (values.depth !== undefined &&
          values.depth !== 'all' &&
          (!/^(0|[1-9]\d*)$/.test(values.depth) || !Number.isSafeInteger(Number(values.depth)))) ||
        (values.fields !== undefined &&
          values.fields
            .split(',')
            .some((k: string) => !['structure', 'layout', 'typography', 'color', 'text'].includes(k)))
      )
        throw new CliError(
          'USAGE_INVALID',
          'Choose compatible inspect selectors and field groups; run adg inspect --help.',
        );
    }
    if (command === 'impact') {
      const kinds = ['source', 'token', 'file', 'base'].filter(key => values[key] !== undefined),
        seen = new Set();
      for (const token of ('tokens' in parsed ? parsed.tokens : [])!)
        if (token.kind === 'option' && !['json', 'help', 'version', 'source', 'token'].includes(token.name)) {
          if (seen.has(token.name))
            throw new CliError('USAGE_INVALID', `Do not repeat --${token.name}; run adg impact --help.`);
          seen.add(token.name);
        }
      if (
        positionals.length ||
        kinds.length !== 1 ||
        strings.impact.some(
          key =>
            values[key] !== undefined &&
            (Array.isArray(values[key]) ? (values[key] as string[]) : [values[key] as string]).some(
              value => !value.trim(),
            ),
        ) ||
        (values.theme !== undefined && !['both', 'light', 'dark', 'system'].includes(values.theme)) ||
        (values.part !== undefined && (kinds[0] !== 'source' || values.source!.length !== 1)) ||
        (values.head !== undefined && kinds[0] !== 'base') ||
        ((values.line !== undefined || values.symbol !== undefined) && kinds[0] !== 'file') ||
        (values.line !== undefined && (!/^[1-9]\d*$/.test(values.line) || !Number.isSafeInteger(Number(values.line))))
      )
        throw new CliError(
          'USAGE_INVALID',
          'Choose one nonempty impact selector family and compatible options; run adg impact --help.',
        );
    }
    if (command === 'owner') {
      const kinds = ['file', 'text', 'color', 'token', 'part', 'transition'].filter(key => values[key] !== undefined);
      const seen = new Set();
      for (const token of ('tokens' in parsed ? parsed.tokens : [])!)
        if (token.kind === 'option' && !['json', 'help', 'version'].includes(token.name)) {
          if (seen.has(token.name))
            throw new CliError('USAGE_INVALID', `Do not repeat --${token.name}; run adg owner --help.`);
          seen.add(token.name);
        }
      if (values.transitions && !['token', 'file'].includes(kinds[0]))
        throw new CliError('USAGE_INVALID', 'Use --transitions with --file or --token.');
      if (
        positionals.length ||
        kinds.length !== 1 ||
        strings.owner.some(key => values[key] !== undefined && !(values[key] as string).trim()) ||
        (values.theme !== undefined && !['both', 'light', 'dark', 'system'].includes(values.theme)) ||
        ((values.line !== undefined || values.symbol !== undefined) && kinds[0] !== 'file') ||
        (values.part !== undefined &&
          (values.line !== undefined ||
            values.symbol !== undefined ||
            values.locale !== undefined ||
            values.contains !== undefined)) ||
        ((values.contains !== undefined || values.locale !== undefined) && kinds[0] !== 'text') ||
        (values.line !== undefined && (!/^[1-9]\d*$/.test(values.line) || !Number.isSafeInteger(Number(values.line))))
      )
        throw new CliError(
          'USAGE_INVALID',
          'Choose one nonempty owner input and compatible options; run adg owner --help.',
        );
    }
    if (command === 'diff' && (typeof values.base !== 'string' || !values.base!.trim()))
      throw new CliError('USAGE_INVALID', 'Set --base to a Git revision; run adg diff --help.');
    if (
      (['init', 'types'].includes(command) && positionals.length) ||
      (['open', 'migrate'].includes(command) && positionals.length > 1)
    )
      throw new CliError('USAGE_INVALID', `Invalid arguments; run adg ${command} --help`);
    if (command === 'compare') {
      if (values['out-dir'] !== undefined && !values['out-dir'].trim())
        throw new CliError('USAGE_INVALID', 'Set --out-dir to a directory.');
      const hasSingleOverride = ['fixture', 'region', 'selector', 'page', 'origin', 'viewport', 'click'].some(
        key => values[key] !== undefined,
      );
      if (values.all && values.impacted)
        throw new CliError('USAGE_INVALID', 'Choose --all or --impacted, not both; run adg compare --help');
      if (values.all) {
        if (values.frame !== undefined || values.base !== undefined || hasSingleOverride)
          throw new CliError('USAGE_INVALID', `Invalid arguments; run adg ${command} --help`);
      } else if (values.impacted) {
        if (hasSingleOverride || values.frame === '')
          throw new CliError('USAGE_INVALID', `Invalid arguments; run adg ${command} --help`);
      } else if (positionals.length !== 1 || !values.frame || values.base !== undefined) {
        throw new CliError('USAGE_INVALID', `Invalid arguments; run adg ${command} --help`);
      }
    }
    if (command === 'link' && positionals.length !== 1)
      throw new CliError('USAGE_INVALID', 'Expected one viewer URL. Run adg link --help.');
    if (
      command === 'service' &&
      (positionals.length !== 1 ||
        !serviceActions.includes(positionals[0]) ||
        (['port', 'public-origin'].some(name => values[name] !== undefined) && positionals[0] !== 'install'))
    )
      throw new CliError('USAGE_INVALID', 'Invalid arguments; run adg service --help');
    if (command === 'skill') {
      const [action = 'list', ...rest] = positionals;
      const hasTarget = values.target !== undefined,
        hasDir = values.dir !== undefined;
      if (
        !skillActions.includes(action) ||
        strings.skill.some(key => values[key] !== undefined && !(values[key] as string).trim()) ||
        rest.some(name => !name.trim()) ||
        (action === 'list' && (rest.length || hasTarget || hasDir)) ||
        (action === 'path' && (rest.length > 1 || hasTarget || hasDir)) ||
        (action === 'install' && (hasTarget === hasDir || (hasTarget && !skillTargetNames.includes(values.target!))))
      ) {
        throw new CliError('USAGE_INVALID', 'Choose a skill action and valid options; run adg skill --help.');
      }
    }
    if (command === 'root') {
      const [action, directory, ...extra] = positionals;
      if (
        extra.length ||
        !rootActions.includes(action) ||
        (['add', 'remove'].includes(action) && !directory) ||
        (action === 'list' && directory) ||
        (values.depth !== undefined && action !== 'add')
      )
        throw new CliError('USAGE_INVALID', 'Invalid arguments; run adg root --help');
    }
    if (command === 'comments') {
      const [action = 'list', id, ...extra] = positionals;
      const migration = action === 'migrate';
      const write = action === 'reply' || action === 'resolve';
      const hasFilter = ['status', 'source', 'frame'].some(key => values[key] !== undefined);
      if (
        !commentActions.includes(action) ||
        extra.length ||
        (action === 'list' || migration ? id !== undefined : !id?.trim() || hasFilter) ||
        (write ? values.author === undefined : values.author !== undefined || values.message !== undefined) ||
        (values.apply && !migration) ||
        (migration && hasFilter) ||
        (action === 'reply' && values.message === undefined) ||
        strings.comments.some(key => values[key] !== undefined && !(values[key] as string).trim()) ||
        (values.status !== undefined && !['open', 'resolved', 'all'].includes(values.status))
      ) {
        throw new CliError('USAGE_INVALID', 'Choose a comment action and its options. Run adg comments --help.');
      }
    }
    if (command === 'serve' && positionals.length)
      throw new CliError('USAGE_INVALID', 'Invalid arguments; run adg serve --help');
    if (
      command === 'serve' &&
      ((values['print-key'] && values['rotate-key']) ||
        (values.port !== undefined && (values['print-key'] || values['rotate-key'])))
    )
      throw new CliError('USAGE_INVALID', 'Choose --print-key or --rotate-key without --port; run adg serve --help');
  } else if (
    values.json &&
    values.help &&
    ['root', 'service', 'skill'].includes(command) &&
    (positionals.length > 1 ||
      (positionals.length &&
        !(command === 'root' ? rootActions : command === 'service' ? serviceActions : skillActions).includes(
          positionals[0],
        )))
  ) {
    throw new CliError('USAGE_INVALID', `Invalid arguments; run adg ${command} --help`);
  }
  return { command, values, positionals, explicit };
}
const rootActions = ['add', 'remove', 'list', 'scan'];
const serviceActions = ['install', 'uninstall', 'status', 'logs', 'migrate'];
const skillActions = ['list', 'path', 'install'];
const skillTargetNames = ['codex', 'claude-code', 'antigravity', 'cursor', 'agents'];
const commentActions = ['list', 'read', 'reply', 'resolve', 'migrate'];
const galleryActions = ['list', 'export', 'submit', 'connect', 'disconnect', 'status'];

function commandIdentity({
  command,
  positionals = [],
  values,
}: {
  command: string;
  positionals?: string[];
  values?: CliValues;
}) {
  const actions =
    command === 'scene'
      ? ['list', 'check', 'render']
      : command === 'root'
        ? rootActions
        : command === 'service'
          ? serviceActions
          : command === 'skill'
            ? skillActions
            : command === 'comments'
              ? commentActions
              : command === 'gallery'
                ? galleryActions
                : [];
  const action =
    positionals[0] ?? ((command === 'comments' || command === 'skill') && !values?.help ? 'list' : undefined);
  return actions.includes(action!) ? `${command} ${action}` : command;
}

function jsonRequested(args: string | string[]) {
  const separator = args.indexOf('--');
  return (separator < 0 ? args : args.slice(0, separator)).includes('--json');
}

function errorCommand(args: string[]) {
  while (args[0] === '--json') args = args.slice(1);
  if (commands.includes(args[0])) return commandIdentity({ command: args[0], positionals: args.slice(1) });
  return args[0] && !args[0].startsWith('-') ? 'open' : 'adg';
}

async function dispatch(
  { command, values, positionals }: ReturnType<typeof parseCli>,
  cwd: string,
  output: Output,
  serviceOptions: ServiceOptions,
  skillOptions: SkillOptions,
): Promise<{ data: unknown; warnings?: unknown[] }> {
  if (command === 'gallery') {
    const result = await (await import('./gallery.ts')).gallery(cwd, positionals, values);
    if (!values.json) output.log(JSON.stringify(result.data, null, 2));
    return result;
  }
  if (command === 'sculta') {
    const data = await (await import('./toolkit/sculta.ts')).sculta(positionals, values, cwd);
    if (!values.json) output.log([data.diagnostics, data.png, data.glb, data.svg].join('\n'));
    return { data };
  }
  if (command === 'measure') {
    const data = await (await import('./toolkit/measure.ts')).measure(cwd, positionals, values);
    if (!values.json) output.log(JSON.stringify(data, null, 2));
    return { data };
  }
  if (command === 'migrate')
    return {
      data: await (
        await import('./toolkit/migrate.ts')
      ).migrate(positionals[0] === undefined ? cwd : path.resolve(cwd, positionals[0]), output.log),
    };
  if (command === 'skill') {
    const [action = 'list', ...names] = positionals;
    return (await import('./skill.ts')).runSkill(action, names, values, { ...skillOptions, cwd, log: output.log });
  }
  if (command === 'link') {
    const { previewTarget, previewURL } = await import('./link.ts');
    const data = { url: previewURL(positionals[0], previewTarget(values as Parameters<typeof previewTarget>[0])).href };
    if (!values.json) output.log(data.url);
    return { data };
  }
  if (command === 'service') {
    const options = { ...serviceOptions, output: output.log };
    if (values['state-dir'] !== undefined) values = { ...values, 'state-dir': path.resolve(cwd, values['state-dir']) };
    return (await import('./service.ts')).service(positionals[0], values, options);
  }
  if (command === 'root') {
    const [action, directory] = positionals;
    const registry = await import('./hub/registry.ts');
    const state = path.resolve(cwd, values['state-dir'] ?? registry.defaultStateDirectory);
    const options = { cwd, error: output.progress };
    const result =
      action === 'add'
        ? await registry.addRoot(directory, values.depth === undefined ? 2 : Number(values.depth), state, options)
        : action === 'remove'
          ? await registry.removeRoot(directory, state, options)
          : action === 'scan'
            ? await registry.scanRoots(directory, state, options)
            : { data: { stateDirectory: state, roots: await registry.listRoots(state), affected: [] } };
    if (!values.json) output.log(JSON.stringify(result.data.roots, null, 2));
    return result;
  }
  if (command === 'serve') {
    const { defaultStateDirectory } = await import('./hub/registry.ts');
    const stateDirectory = path.resolve(cwd, values['state-dir'] ?? defaultStateDirectory);
    const key = await (await import('./hub/auth.ts')).hubKey(stateDirectory, { rotate: !!values['rotate-key'] });
    if (!values.json && !values['print-key']) output.log('Hub key rotated.');
    return {
      data: values['print-key']
        ? { action: 'print-key', stateDirectory, key }
        : { action: 'rotate-key', stateDirectory, rotated: true },
    };
  }
  if (command === 'review' && values.read) {
    const link = /^https?:\/\//i.test(values.read);
    const root =
      (link || path.isAbsolute(values.read)) && (!values['out-dir'] || path.isAbsolute(values['out-dir']))
        ? cwd
        : discoverRoot(cwd);
    const data = await (
      await import('./toolkit/task-evidence.ts')
    ).taskEvidence(link ? values.read : path.resolve(root, values.read), {
      item: values.item,
      pixels: values.pixels,
      blind: values.blind,
      outDir: values['out-dir'] ? path.resolve(root, values['out-dir']) : undefined,
    });
    if (!values.json) output.log(JSON.stringify(data, null, 2));
    return { data };
  }
  const config = await loadConfig(cwd);
  if (command === 'scene') {
    const result = await (
      await import('./toolkit/scene-commands.ts')
    ).sceneCommand(config, positionals[0], positionals.slice(1), values as typeof values & { layer?: string });
    if (!values.json) output.log(JSON.stringify(result.data, null, 2));
    return result;
  }
  if (command === 'review' && values.recent) {
    const reviews = await (await import('./toolkit/task-catalog.ts')).localTaskReviews(config, !!values.local);
    if (!values.json) output.log(JSON.stringify(reviews, null, 2));
    return { data: { reviews } };
  }
  if (command === 'review' && (values.task || values.prototype)) {
    const result = await (
      await import('./toolkit/task-review.ts')
    ).taskReview(config, values.prototype ?? values.task!, {
      title: values.title,
      labels: values.label,
      startPrototype: values.mode === undefined ? undefined : values.mode === 'prototype',
      scale: values.scale ? Number(values.scale) : undefined,
      viewport: values.viewport,
      out: values.out,
      theme: values.theme,
      local: !!values.local,
    });
    if (!values.json) {
      output.log('localUrl' in result.data ? result.data.localUrl : result.data.path);
      for (const item of result.data.items) {
        for (const [role, checks] of Object.entries(item.controlChecks)) {
          const count = checks.findings.length;
          if (count || checks.pageErrors || checks.limited || checks.unavailable)
            output.progress(
              'adg: ' +
                item.id +
                '.' +
                role +
                ' control checks ' +
                (checks.unavailable ? 'unavailable' : count + ' finding(s)' + (checks.limited ? ', partial' : '')) +
                (checks.pageErrors ? ', ' + checks.pageErrors + ' page error(s)' : '') +
                '. Use --json for measurements.',
            );
        }
      }
    }
    return result;
  }
  const defaultRender = command === 'render' && !positionals.length && !values.impacted && !values.base;
  const defaultReview =
    command === 'review' &&
    !positionals.length &&
    !['commit', 'frame', 'group', 'layer', 'kind', 'exempt', 'proposed'].some(key => values[key] !== undefined);
  const sceneMode = values.scenes || values.scene?.length;
  const defaultScenes =
    (defaultRender || defaultReview) &&
    config.sceneProvider &&
    !listSources(config.design, config.sources).length &&
    !archFiles(config.arch).length;
  if (command === 'review' && (sceneMode || defaultScenes)) {
    if (['target', 'no-difference', 'max-frames', 'scale', 'viewer-url'].some(key => values[key] !== undefined))
      throw new CliError(
        'USAGE_INVALID',
        'Scene reviews accept layer, base, head, theme, title and out. Select explicit design sources for authored-frame review options.',
      );
    const result = await (
      await import('./toolkit/scene-review.ts')
    ).sceneReview(
      config,
      values.scene ?? [],
      values as Parameters<typeof import('./toolkit/scene-review.ts').sceneReview>[2],
    );
    if (!values.json) output.log(JSON.stringify(result.data, null, 2));
    return result;
  }
  if (command === 'comments') {
    const [action = 'list', id] = positionals;
    const stateDir = values['state-dir'] ? path.resolve(cwd, values['state-dir']) : undefined;
    const { changeComment, listComments, readCommentContext, migrateComments } = await import('./comments.ts');
    if (action === 'migrate') {
      const data = await migrateComments(config, stateDir, { apply: !!values.apply });
      if (!values.json) output.log(JSON.stringify(data, null, 2));
      return { data };
    }
    const data =
      action === 'list'
        ? await listComments(config.root, stateDir, {
            status: values.status ?? 'open',
            source: values.source as string | undefined,
            frame: values.frame as string | undefined,
          })
        : action === 'read'
          ? await readCommentContext(config, stateDir, id)
          : await changeComment(
              config.root,
              stateDir,
              { action, id, message: values.message },
              { author: values.author },
            );
    if (!values.json) output.log(JSON.stringify(data, null, 2));
    return { data };
  }
  if (command === 'motion') {
    if (values.coverage)
      return (await import('./toolkit/motion-coverage.ts')).motionCoverage(config, values.json ? () => {} : output.log);
    const { loadMotionPatterns, patternParameters } = await import('./toolkit/motion-patterns.ts');
    const { milliseconds, motionTokenCss, tokenValue } = await import('./toolkit/motion-primitives.ts');
    const { tokens, springs, patterns } = loadMotionPatterns(config);
    if (values.css) {
      output.log(motionTokenCss(tokens).trimEnd());
      return { data: null };
    }
    const used = new Set(
      [...patterns.values()].flatMap(pattern =>
        ['enter', 'exit'].flatMap(direction => Object.values(patternParameters(pattern, direction))),
      ),
    );
    const names = Object.fromEntries(
      [...tokens.light]
        .filter(([name]) => used.has(name) || /^--(?:adg-motion|motion)-/.test(name))
        .map(([name, value]) => [
          name,
          { light: value, ...(tokens.dark.has(name) ? { dark: tokens.dark.get(name) } : {}) },
        ]),
    );
    const durationRanges: Record<string, Record<string, unknown>> = {};
    for (const [id, pattern] of patterns) {
      for (const direction of ['enter', 'exit']) {
        const { minDuration, maxDuration } = patternParameters(pattern, direction);
        if (!minDuration) continue;
        (durationRanges[id] ??= {})[direction] = {
          minDuration,
          maxDuration,
          ...Object.fromEntries(
            ['light', 'dark'].map(theme => [
              theme,
              {
                min: milliseconds(tokenValue(tokens, theme, minDuration)),
                max: milliseconds(tokenValue(tokens, theme, maxDuration)),
              },
            ]),
          ),
        };
      }
    }
    const data = { tokens: names, springs, durationRanges };
    if (!values.json) output.log(JSON.stringify(data, null, 2));
    return { data };
  }
  if (command === 'inspect') {
    const { inspect } = await import('./toolkit/inspect.ts');
    return inspect(
      config,
      positionals,
      {
        ...(values as Parameters<typeof inspect>[2]),
        ...(values['state-dir'] !== undefined ? { 'state-dir': path.resolve(cwd, values['state-dir']) } : {}),
      },
      { log: output.log },
    );
  }
  if (command === 'impact') {
    const { impact } = await import('./toolkit/impact.ts');
    return impact(
      config,
      {
        ...(values as Parameters<typeof impact>[1]),
        ...(values['state-dir'] !== undefined ? { 'state-dir': path.resolve(cwd, values['state-dir']) } : {}),
      },
      { log: output.log },
    );
  }
  if (command === 'owner')
    return (await import('./toolkit/owner.ts')).owner(
      config,
      {
        ...values,
        ...(values['state-dir'] !== undefined ? { 'state-dir': path.resolve(cwd, values['state-dir']) } : {}),
      },
      { log: output.log },
    );
  if (command === 'types')
    return { data: (await import('./toolkit/project.ts')).types(config, values.json ? null : output.log) };
  if (command === 'init') return { data: (await import('./toolkit/project.ts')).init(config, output.log) };
  if (command === 'compare')
    return (await import('./toolkit/compare.ts')).compare(config, positionals, values, { log: output.log });
  if (command === 'diff')
    return (await import('./toolkit/diff.ts')).diff(config, positionals, values, { log: output.log });
  if (command === 'review') {
    const { review } = await import('./toolkit/review.ts');
    return review(config, values as Parameters<typeof review>[1], { log: output.log, sources: positionals });
  }
  if (command === 'render' && (sceneMode || defaultScenes)) {
    if (values.frame !== undefined || values.scale !== undefined)
      throw new CliError(
        'USAGE_INVALID',
        'Scene rendering uses declared viewports. Use adg scene render <id> or select an explicit design source for frame and scale options.',
      );
    const result = await (
      await import('./toolkit/scene-commands.ts')
    ).sceneCommand(config, 'render', [], values as typeof values & { layer?: string });
    if (!values.json) output.log(JSON.stringify(result.data, null, 2));
    return result;
  }
  const toolkit = await import('./toolkit/commands.ts');
  type SceneChecks = Awaited<ReturnType<typeof import('./toolkit/scene-commands.ts').captureScenes>>;
  type CommandResult = { data: { complete: boolean; sceneChecks?: SceneChecks }; warnings?: unknown[] };
  let result: CommandResult;
  let sourceFailure: unknown;
  const includeScenes =
    command === 'check' &&
    config.sceneProvider &&
    !positionals.length &&
    !values.impacted &&
    !values['source-only'] &&
    !values['motion-only'];
  try {
    result = (
      command === 'check'
        ? await toolkit.check(config, positionals, values, output.log, output.progress)
        : await toolkit.render(config, positionals, values, output.log)
    ) as CommandResult;
  } catch (error) {
    const failure = error as CommandResult;
    if (!includeScenes || !failure.data) throw error;
    sourceFailure = error;
    result = { data: failure.data, warnings: failure.warnings };
  }
  if (includeScenes) {
    result.data.sceneChecks = await (
      await import('./toolkit/scene-commands.ts')
    ).captureScenes(config, [], { theme: 'both' });
    result.data.complete = result.data.complete && result.data.sceneChecks.complete;
    if (sourceFailure) throw sourceFailure;
    if (!result.data.sceneChecks.complete)
      throw new CliError('CHECK_FAILED', 'Some application scenes failed.', {
        data: result.data,
        warnings: result.warnings,
      });
  }
  return result;
}
async function main(
  args = process.argv.slice(2),
  cwd = process.cwd(),
  {
    stdout = process.stdout.write.bind(process.stdout),
    stderr = process.stderr.write.bind(process.stderr),
    exit = (code: number) => {
      process.exitCode = code;
    },
    serviceOptions,
    skillOptions,
    openOptions,
    hubOptions,
    signals = process,
    stdoutEvents = process.stdout,
  }: MainOptions = {},
) {
  let command = errorCommand(args),
    parsed: ReturnType<typeof parseCli> | undefined;
  const json = jsonRequested(args);
  let output = createOutput({ json, command, stdout, stderr });
  let code;
  try {
    parsed = parseCli(args);
    command = parsed.values.help ? 'help' : parsed.values.version ? 'version' : commandIdentity(parsed);
    output = createOutput({
      json,
      command,
      stdout,
      stderr,
      revealKey: command === 'serve' && !!parsed.values['print-key'],
    });
    if (command === 'help') {
      const text = help(parsed.explicit ? parsed.command : undefined);
      if (json)
        output.success({ subject: parsed.explicit ? commandIdentity(parsed) : null, usage: text.split('\n')[0], text });
      else output.log(text);
      code = 0;
    } else if (command === 'version') {
      if (json) output.success({ version: VERSION });
      else output.log(VERSION);
      code = 0;
    } else if (
      command === 'open' ||
      (command === 'serve' && !parsed.values['print-key'] && !parsed.values['rotate-key'])
    ) {
      const { defaultStateDirectory } = await import('./hub/registry.ts');
      const stateDirectory = path.resolve(cwd, parsed.values['state-dir'] ?? defaultStateDirectory);
      const port = parsed.values.port === undefined ? (command === 'open' ? 0 : 4310) : Number(parsed.values.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535)
        throw new CliError('USAGE_INVALID', '--port must be an integer from 0 to 65535.');
      const { runForeground } = await import('./lifecycle.ts');
      const start: ForegroundStart =
        command === 'open'
          ? async callbacks =>
              (await import('./open.ts')).open(
                parsed!.positionals,
                parsed!.values as Parameters<typeof import('./open.ts').open>[1],
                {
                  ...openOptions,
                  cwd,
                  ...callbacks,
                },
              )
          : async callbacks =>
              (await import('./hub.ts')).startHub({ ...hubOptions, port, stateDirectory, ...callbacks });
      const run = () =>
        runForeground(command, start, {
          output,
          json,
          signals,
          stdoutEvents,
          context: { ...parsed, command, stateDirectory },
        });
      code = json ? await withHumanOutput(run, stderr) : await run();
    } else {
      const run = () => dispatch(parsed!, cwd, output, serviceOptions, skillOptions);
      const result = json ? await withHumanOutput(run, stderr) : await run();
      if (json) output.success(result.data, result.warnings);
      else {
        const data = result.data as { key?: string; localUrlUnavailable?: { message: string } } | null;
        if (command === 'serve' && parsed.values['print-key']) stdout(`${data!.key}\n`);
        else if (data?.localUrlUnavailable) output.progress('adg: ' + data.localUrlUnavailable.message);
      }
      code = 0;
    }
  } catch (error) {
    code = output.failure(error, {
      ...parsed,
      command,
      ...(parsed?.values['state-dir'] ? { stateDirectory: path.resolve(cwd, parsed.values['state-dir']) } : {}),
    });
  }
  exit(code);
  return code;
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
