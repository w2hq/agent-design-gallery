# Design toolkit

Consumer authoring and workflow contract for `@whzxc/agent-design-gallery` (`adg`). Run `adg <command> --help --json` for live CLI flags and [agent-interface.md](agent-interface.md) for JSON envelopes and error codes.

Product code owns the shipped UI. Use [source tracks](asset-rules.md#source-tracks) only for a managed library.

## Task review

Start with the [decision at hand](../skills/adg-design/SKILL.md#start-from-the-decision). Skip stages the user has already settled.

- **Style exploration.** Leave the structure and controls open within the brief. Show the defining section as soon as the look is clear. Pause for feedback.
- **Design refinement.** Let the reviewer try the key action in a focused prototype. Use `adg review --prototype=demo.html --local` for a one-off standalone prototype. Repeat `--prototype` for alternatives.
- **Product implementation.** Implement the requested change and verify the real flow. Share one focused review for a substantial visible change. Make small, clear fixes directly.

After the first look, use [independent review and pixel inspection](../skills/adg-design/SKILL.md#inspect-the-rendered-result) where useful. Choose measurements from the rendered design.

For acceptance across related states, use [task review](agent-interface.md#task-review). Recover the chosen report with `adg review --read="$link" --json`. Match data, focus and actions in the product. Check the primary action, secondary controls, adjacent dialogs and recovery. Use recordings only for questions that depend on timing. Keep one-off evidence in the run directory. Promote repeated, hard-to-reach or high-risk states to [scenes](#scenes).

## One-time name migration

```sh
adg migrate /path/to/project
adg service migrate
```

`adg migrate [project]` renames legacy `sdg.config.*`, rewrites `sdg*` imports, updates `.gitignore` from `.sdg/` to `.adg/`, and regenerates `.adg/`. Repeating is safe; mixed old/new config names are refused before editing. `adg service migrate` moves the legacy hub state directory and LaunchAgent without printing keys and lists other LaunchAgents referencing the old path. See [README](../README.md#migrate-an-existing-installation).

## Project layout & tokens

- `adg.config.mjs` (or `.js`/`.ts`) configures `requires`, `design`, `output`, `sources`, `check`, optional `kit`, optional `compare`, and optional `sceneProvider`.
- Run `adg types --json` before typechecking a fresh checkout to regenerate the two `design/.adg` declaration files.
- `design/tokens.css` defines `:root` and `:root[data-theme="dark"]` blocks with required `--font-ui`, `--font-mono`, `--canvas`, and `--text` tokens and single-line `/* Group */` comments for the Tokens board.

### Sources

The default TSX builder uses string JSX with `Frame` and `Icon` imports from `adg`. Export reusable functions and default-export frame declarations. Use HTML `class` attributes. Browser scripts, event handlers, React hooks and npm imports are outside this mode. See [asset rules](asset-rules.md#layers-and-placement) for placement.

### Explore gallery

Use `design/explore.json` with `{title, entries: [{id?,title,description,cover}]}`. A `source.tsx#frame` cover includes its chapter or file. Frame props:

- `title` defaults to variant or name. `entry` selects an entry id.
- `subjects="Card Badge"` curates examples by export (or `source.tsx#Export`).
- `links={{button:'#draft'}}` overrides shared `data-adg-to="surfaces/inbox#list"`. CSS targets accept `back`, `#frame`, `file[.tsx]#frame` or `{to,title}`.

Optional entry `states: [{title,frame}]`, project `actions: [{from,selector,to,title}]` (from allows `*`, `file.tsx#*`) and `parts` by export (`title`, `transparent`, `examples`). Run `adg check`.

### Scenes

Register a development module as `sceneProvider` in project config. Set project-level `sources: []` when the project has no design TSX. This disables TSX discovery and keeps independent architecture discovery. It differs from each scene's `sources` index.

```ts
type Action =
  | { click: string }
  | { fill: { selector: string; value: string } }
  | { press: { selector: string; key: string } }
  | { hover: string }
  | { waitFor: string };
type SceneTarget = {
  url: string;
  ready?: { selector: string };
  actions?: Action[];
  headers?: Record<string, string>;
  clock?: string;
};
type SceneProvider = {
  version: 1;
  buildSnapshot?: boolean;
  scenes: readonly {
    id: string;
    title: string;
    board?: string;
    layer?: string;
    viewport?: string;
    sources?: string[];
  }[];
  legacyFrames?: { source: string; frame: string; scene: string }[];
  legacyChapters?: { layer: string; chapter: string; to: { layer: string; chapter: string } }[];
  start(options: { signal: AbortSignal }): Promise<{
    open(id: string, options: {
      signal: AbortSignal;
      theme: 'light' | 'dark';
      viewport: { width: number; height: number };
    }): Promise<SceneTarget>;
    close(): Promise<void>;
  }>;
};
```

- `layer` matches `[a-z][a-z0-9_-]{0,31}`; `tokens`, `all` and `arch` are reserved. The default is `scenes`. `board` groups chapters within a category. The Scenes tab lists every scene; category tabs can also contain authored TSX. Classification leaves the stable virtual path `scenes/<id>.scene` and the capture viewport unchanged.
- IDs match `[a-z0-9][a-z0-9._-]{0,95}` and remain stable across title, board and code moves. The default board is Scenes. `viewport` is `WIDTHxHEIGHT`, defaults to `1440x900`, and permits 1–4096 pixels per side. Register separate phone scenarios where their forms need acceptance.
- `scene.sources` is a string array of exact project-relative implementation paths, not globs; omission normalizes to `[]`. `--file` only filters this explicit index. A match or absence is not dependency analysis, impact coverage or proof that other scenes can be skipped.
- Keep configuration and catalogue imports free of side effects. The CLI, standalone viewer and hub previews call `start` in a separate worker process. `start` starts a loopback preview and returns once ready. Captures may share a session and open concurrently: isolate scenario state, honor cancellation, clean up partial startup and make `close` idempotent. Restart the viewer after catalogue changes.
- `open` receives the resolved light/dark theme and pixel viewport. Return the real runtime route with deterministic data. The HTTP(S) URL must be loopback without URL credentials. Assets/APIs must share that origin: capture blocks cross-origin requests and WebSockets, including HMR.
- `headers` supplies string HTTP values to the fresh context. Keep secrets out of committed fixtures/logs. Host, Cookie, Connection, Content-Length and CR/LF values are rejected. `clock` fixes browser time from a parseable ISO date string; it does not freeze server time.
- Each action has one operation; up to 64 run in order after navigation. String operands are CSS selectors; `fill` supplies a value, `press` a Playwright key, `waitFor` waits for visibility. Use actual runtime interactions instead of synthetic final-state markup.
- Fresh contexts use the selected viewport/color scheme, `en-US`, `UTC` and blocked service workers. Static capture requests reduced motion. Use `scene render --record` for normal motion. Capture waits for load, actions, optional `ready.selector` and fonts/resources within a 15-second job deadline. Failures identify scene and stage (`start`, `open`, `browser`, `navigate`, `actions`, `ready`, `record`, `capture`).
- The viewer captures visible scenes on demand; reload for fresh runtime edits. CLI render/review outputs persist explicitly. A screenshot is not a TSX DOM inspection surface.

```sh
adg scene list --json
adg scene list --file=src/home.tsx --json
adg scene check home.empty home.populated --theme=both --json
adg scene render home.populated --theme=system --out-dir=output/scenes --json
adg scene render home.populated --record --out-dir="$run" --json
adg open . --asset=scenes/home.populated.scene
```

[Scene commands](agent-interface.md#scene) select by ID, exact file or layer. Omit IDs for all scenes. Use `render --record` for normal-speed video alongside the PNG. Include hover and click actions to show feedback.

### Component-library kits

Relative CSS `@import` paths in kit stylesheets resolve from the importing file and stay within the project root.

Set `kit` in `adg.config.mjs` (`engine: 'react'`, `roots`, `ui`, `packages`, `css`, `tokens: 'tailwind-kit'`) so design TSX imports real shared primitives and stateless Level 2 views directly while `adg check` enforces token parity and import boundaries.

### Capture exemptions

Mark frames that intentionally opt out of static pixel-capture assertions (for example native desktop-only frames or dynamic host shells) with explicit capture-exemption metadata on `<Frame>` so `adg check` and `adg compare` record the exemption explicitly rather than failing or silently skipping.

## Styling

For authored production frames, follow these rules. [Studies](#study-styling) have their own styling allowances.

- Use semantic tokens from `design/tokens.css` (Tailwind v4 `@theme inline` `--color-*` mappings in kit mode); avoid literal paint colors or shadows outside approved artwork.
- Use `style` only for computed geometry. [Signature moments](asset-rules.md#signature-moments) may use a scoped `<style>` and free-form geometry within their frame.
- Embed local fonts/images offline via `?url` or `design/art/` stylesheets; never depend on external font CDNs during capture.
- Each frame draws one declared form and appearance; see [frame admission](asset-rules.md#states-frame-names-and-fidelity).

## Direction exploration

Use the lightest [task review](#task-review) that answers the question. A visual sketch can stand alone. Use the authored study process below only for projects that request or require TSX studies.

### Authored studies

Use [studies](asset-rules.md#studies) when the project requests authored TSX options.

1. Preserve the current render as a reference. Keep the brief focused on the audience, task and open design question. Store external references and screenshots outside Git.
2. Try distinct compositions in `design/studies/`. Match real data for comparable actions. Let the task determine the controls, frame sizes and interaction model. Show the first idea promptly.
3. For refinement, run `adg check --read-only --json` and render relevant themes. Inspect the task, hierarchy and details against the reference. Include a runnable prototype for interactions.
4. Share `adg review --base=<rev> --max-frames=0 --json` for a decision across authored options. Retain the selected evidence in `runs/`.
5. When implementation is requested, carry selected details into tokens and relevant production frames. Use [signature moments](asset-rules.md#signature-moments) where useful. Follow project approval rules and retire temporary studies after checking consumers.

### Study styling

Scope study CSS inside `<style>` under the frame's single root (`[data-theme="light"] [data-study="..."]` / `[data-theme="dark"] ...`) without polluting `design/tokens.css`. Embedded study WOFF2 fonts via `?url` must stay `<= 100 KiB` pre-base64.

## Frame transitions

Author frame-to-frame transitions declaratively in design sources alongside `design/motion-patterns.json` (`adg check --transitions`, `adg motion --coverage`, `adg inspect --transition=<id>`). CSS motion in existing frames warns by default; `check.strictMotion: true` enforces motion coverage and pattern registration. See `src/toolkit/motion.ts` and `adg motion --help` for schema details.

## Check

`adg check --read-only --json` validates config, tokens, TSX builds, layer boundaries (`strictLayers`), lifecycle (`lifecycle`), motion (`strictMotion`), implementation mappings, and source hygiene (`sourceHygiene`).

Use `adg check --inventory --json` for a read-only audit of the whole library. Check [observed consumers and bindings](agent-interface.md#check) alongside duplicate warnings. Confirm the purpose of a variant before merging it. Keep distinct failure, recovery, platform and language cases even when their layout matches.

A full project check with a provider also captures scenes in both themes and attaches `data.sceneChecks`. Source findings and scene failures both affect the result. Explicit source operands and scoped source, motion or impact checks keep their declared scope.

When changing a check, run it on real consumer repositories with both a compliant and a violating sample before landing; a clean repository alone leaves missed violations and false positives untested. Validate inputs assigned at runtime, such as `compare.port: 0`, separately from their static shape.

#### Scene review

```sh
adg render --scenes --json
adg review --scenes --json
adg review --scene=home.populated --base=<rev> --json
adg review --scenes --layer=surfaces --base=<rev> --head=<rev> --json
```

Projects that contain both scenes and authored sources require an explicit track for default `render` and `review`. Choose `--scenes` or name design sources. In a scene-only project these commands default to all scenes. Render and review default to the system theme; use `--theme=both` for paired captures. `review --scene=<id>` selects one or more IDs, and `--layer=<category>` can filter either Git endpoint when used in scene mode.

Scene review writes offline HTML, either a current selection or a Git base comparison. Without `--head`, the comparison uses the working tree for the current side. The capture worker installs historical dependencies from the snapshot's lockfile and starts the provider at each endpoint. Set `sceneProvider.buildSnapshot: true` in the active project when historical scenes need generated assets. ADG runs the archived project's `npm run build` inside each Git snapshot after installing its dependencies. Reports include viewport, classification and pixel evidence. Check completion and follow [review handoff](#review-handoff). For proposal-to-implementation acceptance, bring the selected reference and implemented scene together in a [task review](#task-review).

### Scene comments and migration

Declare exact retired-frame aliases, with project-relative source paths and registered stable scene IDs:

```js
legacyFrames: [
  { source: 'design/surfaces/home.tsx', frame: 'empty', scene: 'home.empty' },
]
```

Do not infer by basename, declaration order or appearance, or map one old source/frame pair ambiguously.

```sh
adg comments migrate --json
adg comments migrate --apply --json
```

Inspect the dry-run plan first. Apply converts uniquely mapped frame anchors to scene anchors, retaining `legacyAnchor`, thread identity/history and a backup before atomic replacement. Legacy element anchors are always skipped with `element-requires-remap`, even when their source/frame has an alias; their coordinates and DOM identity are not transferred to screenshots. Preserve those threads for explicit remapping. Unmapped/ambiguous/unsupported anchors are also reported and preserved; reruns skip migrated threads. Verify old frame and migrated comment links through the viewer. This is separate from `adg migrate`.

Scene comments follow stable IDs across classification changes. For retired chapters, add `legacyChapters: [{ layer, chapter, to: { layer, chapter } }]` with one current destination per old layer/chapter. Apply preserves viewport, coordinates and history while updating scene and chapter classification. Split chapters without a unique explicit destination remain `chapter-requires-remap`.

## Compare fixture coverage

Configure `check.compareFixtures` to control missing-fixture diagnostics (`warn` or `error`) across frames declared for compare verification.

## Implementation mappings

`design/implementation.json` (version 1) maps design sources/frames to real implementation counterparts (`file`, optional `symbol` or unique `anchor`, optional `fixture`). `adg check --read-only` validates every binding against disk; `adg owner <file>` ranks owning design sources from mappings and imports.

### Migrate a mapping table

Convert legacy or manual mapping tables into `design/implementation.json` version 1 entries without redundant anchors, using explicit unique anchors only for non-exported or non-JS/TS symbols, and verify with `adg check --read-only --json`.

## Workflow

For explicitly maintained scenes, update scenario inputs as needed and check the affected path with `adg scene check <id> --theme=system --json`.

For an existing TSX library, locate owners with `adg owner --file=<path> --json` and reuse relevant parts. A Scene can complement the composition without replacing it.

1. Record the task's starting commit (`base=$(git rev-parse HEAD)`).
2. Implement everyday layout and behavior changes with shared components and runtime tokens, then verify the owning design and update its source or binding where needed. Shared views often need only a single edit. Keep shared `kit` view modules split by section (`< ~300` lines per file).
3. During iteration, use scoped checks and captures such as `adg check --impacted --base="$base" --read-only --json`, `adg render <source>` or `adg compare <source> --all`.
4. Run required product checks and share the relevant [review](#review-handoff). Reserve whole-library checks and Compare for governance or project requirements.

`adg check` enforces token compliance in both light and dark automatically; run visual self-checks (`adg render`, `adg compare`) in the default single theme unless touching color/shadow/border tokens, theme-conditional styles (`dark:` / `[data-theme="dark"]`), `data-brand` artwork, translucent/gradient/chart paint, a new direction, or initial `kit` setup (then use `--theme=both`). New directions start with [direction exploration](#direction-exploration).

## Layout review

Verify one focal point, clear hierarchy, consistent spacing rhythm, realistic long-name/multi-item fixture scale, zero clipping/overlap, and clean empty/loading/error/stale states before handoff.

## Impact and selective commands

`adg impact --base=<rev> --json` computes changed design sources, dependent frames, token reachability, and mappings from Git history. Selective `check --impacted`, `render --impacted`, `diff --impacted`, and `compare --impacted` reuse the same impact graph and emit `IMPACT_COVERAGE_PARTIAL` or `IMPACT_NO_CHANGES` warnings with full-project recovery `argv` when needed.

## Git frame diff

`adg diff --base=<rev> --json` compares Before/After frames in an isolated historical worktree, pairing added/removed/direct/inherited/moved frames and exported parts across both themes. See [agent-interface.md#diff](agent-interface.md#diff) and [crop/part workflow](asset-rules.md#crop-and-part-frames).

## Review handoff

Share one HTML review per scope. Use [task review](#task-review) for mixed evidence or the focused scene and frame commands for individual tracks. Share the clickable `data.localUrl` when available. For IAB annotations, return to the marked state and version, then verify the revision before sharing an updated link.

### Authored frame reviews

```sh
adg review --base=<rev> --no-difference --json
adg review --base=<rev> --format=embed --target=antigravity --json
adg review --base=<rev> --format=embed --target=codex --json
adg review --base=<rev> --max-frames=0 --json
adg review --commit=<rev1> --commit=<rev2> --no-difference --json
adg review --exempt --json
adg review surfaces/a.tsx#f1 surfaces/b.tsx#f2 --title="Batch 1" --json
adg review --group=Plugins --proposed --json
```

- Pass `--base=<task-start-commit>` (plus optional positional `[source...]` operands to ignore unrelated dirty edits, `--head=<rev>` for commit-to-commit review, or repeatable `--commit=<rev>` for individual commits), or omit `--base`/`--commit` to review an arbitrary current frame set (`source[#frame]...`, `--frame`, `--group`, `--layer`, `--exempt`, `--proposed`, optional `--title`).
- Expressive frames (`data.expressiveFrames`) are always labeled and previewed ahead of ordinary caps.
- `--format=html` writes `<output>/review.html` by default. Diff mode previews up to 16 frames and selection mode previews every selected frame. Use `--max-frames=<n>` to set a limit or `0` to preview all frames. Use `--no-difference` to omit pixel-difference PNGs on Git reviews.
- Added, Direct changes, and Selected lead with signature moments, screen-sized frames, and direction studies. Use Frame `group` for variants of the same component or element. High-value frames in mixed families appear separately and high-value families open expanded. Without a `group`, low-density component, host, and specimen frames can group by source. Frame `variant` supplies the pill label.
- A family of four or more low-density variants starts collapsed beneath a full-width pill bar when its section contains more than six previews and includes a high-value frame. The first variant is visible by default. Use the pills to switch the visible variant, Expand to see the family, or a `#review-<index>` link to open a specific preview. Small variants in Added and Selected use a dense grid when expanded. Reviews containing only low-density frames start expanded. Grouped and All frames collapse or expand every family. Zoom retains its own variant pills and uses the arrow keys to navigate the full review in report order.
- TSX previews support independent Light/Dark overrides and 2× PNG copy and download, including from Zoom. Difference PNGs keep their captured theme and resolution. Scene reviews pair Light/Dark captures with `--theme=both` and support Zoom and copy/download of the original captures. Scene headings link to viewer boards when ADG can locate the project.
- HTML reviews return `data.localUrl` for registered projects on a running Hub, or `data.localUrlUnavailable` with a warning and next step. Default Scene reviews use `<output>/scene-review/index.html` at `/p/<slug>/scene-review/`. Named `<output>/<name>.html` reviews use `/p/<slug>/review/<name>.html`.
- `--format=embed` (`--target=antigravity` complete HTML doc, `--target=codex` `< 1 MB` fragment) caps stacked cards at 8 prioritized frames without pixel-diff PNGs. Use `--format=png` only when HTML/embed cannot be used.
- Verify offline exports with network disabled before sharing (embedded fonts, artwork, computed paint, still motion specimens). Source build failures exit 2 with partial results in `data.path` ([agent-interface.md#review](agent-interface.md#review)).

## Compare

`adg compare [--all | --impacted --base=<rev> | <source>] [--out-dir=<dir>] --json` renders design frames alongside live app fixtures configured in `adg.config.mjs` and reports text, layout, and position deltas as a review list. Use `--no-screenshots` for fast text/geometry checks; inspect PNG overlays when visual verification is needed. Read `attention` and both `controlChecks` even on a text match. Check capture bounds and fixture readiness before classifying drift. Inspect clipping on each side independently. The same mistake can appear in both renders.

For offline illustrations or models, keep editable geometry, materials and generator inputs with retained exports. Same-stem artwork such as `design/art/fruit.blend` and `fruit.webp` appears together in inventory. ADG reads the files without running the generator. Use the export in a TSX composition or pass the PNG or static WebP directly to Task Review as `image`. Check transparent bounds with `review --read` and `--pixels` before comparing variants.

## Architecture sources

Architecture sources under configured architecture layers render declarative system/module diagrams via ADG's static architecture builder (`adg check --read-only`, `adg render`) with optional sidecar metadata validated without browser execution. See [architecture assets](asset-rules.md#architecture-assets).
