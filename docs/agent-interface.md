# Agent CLI interface

Schema version 2 contract for `adg --json`. Run `adg <command> --help --json` for live flags and inspect `src/cli-output.ts` / `src/toolkit/inspect.d.ts` for exact TypeScript/JS field definitions. See [design-toolkit.md](design-toolkit.md) for authoring and workflow rules.

## Output discipline

Every CLI command accepts `--json` before the command or among its flags before `--`. Argument parse errors emit JSON when standalone `--json` appears before `--`. Stdout contains only compact newline-terminated JSON (single envelope for finite commands, NDJSON for foreground `open`/`serve`); human logs, progress, and build output go to stderr.

## Envelope and exits

```ts
type NextAction = { argv: string[]; reason: string };
type Diagnostic = { code: string; message: string; next: NextAction[] };
type Envelope<T> = {
  schemaVersion: 2;
  command: string;
  ok: boolean;
  data: T | null;
  warnings: Diagnostic[];
  error: Diagnostic | null;
};
```

- `ok: true` implies `error: null`; `ok: false` implies non-null `error`. `warnings` is always an array.
- Exit codes (JSON and human mode):
  - `0`: completed success or clean foreground shutdown.
  - `1`: completed failing gate (`CHECK_FAILED`, `COMPARE_FAILED`, `DIFF_FAILED`, `MOTION_COVERAGE_FAILED`; `data.complete === true`).
  - `2`: command could not complete (`ok: false`; `data.complete === false` when `complete` is present).

## Error catalog and next actions

Branch on stable `UPPER_SNAKE` codes, never English messages. Every error includes executable `next: [{ argv, reason }]` suggestions (never shell strings, never secret-bearing). Native `EADDRINUSE` maps to `PORT_IN_USE`; fs/network errors map to `IO_FAILED`/`NETWORK_FAILED`; others map to `INTERNAL_ERROR`.

| Category | Code | Exit | Meaning |
| --- | --- | --- | --- |
| Usage | `USAGE_INVALID` | 2 | Invalid arguments, flags, combinations, or subcommands |
| Config | `CONFIG_INVALID` | 2 | Invalid `adg.config.*`, gallery, viewport, or adapter metadata |
| Config | `TOKENS_INVALID` | 2 | `design/tokens.css` load or syntax/structure failure |
| Config | `MIGRATION_REQUIRED` | 2 | Legacy `sdg` project requires `adg migrate` |
| Config | `MIGRATION_CONFLICT` | 2 | Existing destination or LaunchAgent conflicts with migration |
| Version | `VERSION_UNSATISFIED` | 2 | Installed ADG does not satisfy `requires` range |
| Discovery | `DIRECTORY_NOT_FOUND` | 2 | Requested directory missing or not a directory |
| Discovery | `PROJECT_NOT_FOUND` | 2 | Project root or hub project cannot be identified |
| Discovery | `SOURCE_NOT_FOUND` | 2 | Explicit source outside project or not discovered |
| Discovery | `FRAME_NOT_FOUND` | 2 | Explicit frame not found in selected sources |
| Discovery | `ROOT_NOT_REGISTERED` | 2 | Scan/remove root is not registered |
| Discovery | `LEGACY_SOURCE` | 2 | Legacy SVG source instead of TSX or artwork |
| Build/Git | `SOURCE_BUILD_FAILED` | 2 | TSX parse, import, runtime, Frame contract, or architecture failure |
| Build/Git | `GIT_UNAVAILABLE` | 2 | `git` executable unavailable |
| Build/Git | `GIT_BASE_INVALID` | 2 | Repo discovery, base revision, or historical blob read failed |
| Gates | `CHECK_FAILED` | 1 | Completed `check` has rule findings |
| Gates | `COMPARE_FAILED` | 1 | Completed `compare` has position/text differences |
| Gates | `MOTION_COVERAGE_FAILED` | 1 | Completed `motion --coverage` failed coverage gate |
| Render | `PLAYWRIGHT_UNAVAILABLE` | 2 | Packaged Playwright module cannot be loaded |
| Render | `CHROMIUM_UNAVAILABLE` | 2 | Required Chromium executable missing |
| Render | `BROWSER_FAILED` | 2 | Browser launch failed or disconnected |
| Render | `RENDER_FAILED` | 2 | Frame load, measurement, evaluation, or capture failed |
| Compare | `COMPARE_TARGET_NOT_FOUND` | 2 | Requested click or capture target missing |
| Compare | `COMPARE_ADAPTER_FAILED` | 2 | Adapter fixture callback failed |
| Compare | `COMPARE_UNSETTLED` | 2 | Comparison text measurements did not settle within 5s |
| Diff | `DIFF_BASE_DEPENDENCIES_UNAVAILABLE` | 2 | Historical base import/dependency unavailable |
| Diff | `DIFF_FAILED` | 1 | Completed `diff` gate detected changes |
| Diff | `DIFF_REFERENCE_INVALID` | 2 | Missing/invalid/nonunique parent/part reference |
| Diff | `DIFF_UNSETTLED` | 2 | Part/parent snapshots did not settle |
| Diff | `DIFF_SNAPSHOT_UNSUPPORTED` | 2 | Non-static or unattributable snapshot paint |
| Hub/Service | `STATE_INVALID` | 2 | Invalid registry/preferences/migration state JSON |
| Hub/Service | `HUB_KEY_INVALID` | 2 | Invalid hub access key format |
| Hub/Service | `SERVICE_UNSUPPORTED` | 2 | Service command unsupported on this platform |
| Hub/Service | `SERVICE_FAILED` | 2 | `launchctl` operation failed |
| Hub/Service | `WATCH_FAILED` | 2 | File watcher stopped or refresh failed |
| Hub/Service | `SHUTDOWN_FAILED` | 2 | Resource or adapter cleanup failed |
| Network | `PORT_IN_USE` | 2 | Address/port already bound |
| Network | `NETWORK_FAILED` | 2 | Navigation or hub proxy transport failed |
| Network | `AUTH_REQUIRED` | 2 | Fixture returned HTTP 401/403 |
| Internal | `IO_FAILED` | 2 | Unclassified filesystem/access error |
| Internal | `INTERNAL_ERROR` | 2 | Unexpected exception, worker crash, or invariant failure |
| Comments | `COMMENT_NOT_FOUND` | 2 | Board comment thread or message not found |
| Comments | `COMMENT_FORBIDDEN` | 2 | Comment mutation forbidden for caller/author |
| Motion | `MOTION_EDGE_NOT_FOUND` | 2 | Motion transition edge does not exist |
| Owner | `OWNER_MAP_INVALID` | 2 | Invalid `design/implementation.json` mapping table |
| Owner | `OWNER_COLOR_INVALID` | 2 | Invalid color query operand for `adg owner` |
| Owner | `OWNER_INPUT_NOT_FOUND` | 2 | Requested `adg owner` file/symbol input not found |
| Owner | `OWNER_UNSETTLED` | 2 | `adg owner` query could not settle deterministically |
| Owner | `OWNER_INDEX_CHANGED` | 2 | Underlying source files changed during `adg owner` indexing |
| Inspect | `INSPECT_IDENTITY_CONFLICT` | 2 | Duplicate or conflicting `data-adg-id` identity in inspect target |
| Inspect | `INSPECT_FRAME_AMBIGUOUS` | 2 | Inspect target matches multiple frames |
| Inspect | `INSPECT_ELEMENT_NOT_FOUND` | 2 | Requested inspect element selector/id not found |
| Inspect | `INSPECT_PART_NOT_FOUND` | 2 | Requested inspect part export not found |
| Inspect | `INSPECT_SOURCE_UNSUPPORTED` | 2 | Source kind is unsupported by `adg inspect` |
| Inspect | `INSPECT_UNSETTLED` | 2 | Inspect measurement did not settle |
| Inspect | `INSPECT_INPUT_CHANGED` | 2 | Source inputs changed while `adg inspect` was running |
| Impact | `IMPACT_INPUT_NOT_FOUND` | 2 | Requested `adg impact` input path not found |
| Impact | `IMPACT_INPUT_CHANGED` | 2 | Repository files changed during `adg impact` computation |
| Sculta | `SCULTA_UNAVAILABLE` | 2 | Install the external CLI or select its path with `--bin` |
| Sculta | `SCULTA_FAILED` | 2 | Check the model, CLI diagnostics and exported formats |
| Hygiene | `SOURCE_HYGIENE_UNAVAILABLE` | 2 | Required source-hygiene scanner unavailable in current runtime |

Non-fatal warning codes include `EMPTY_SELECTION`, `IMPACT_COVERAGE_PARTIAL`, `IMPACT_NO_CHANGES`, `BROWSER_OPEN_FAILED`, `PROJECT_CONFIG_INVALID`, `SCAN_DIRECTORY_SKIPPED`, `COMPARE_FRAMES_SKIPPED`, `MIGRATION_REFERENCES_REMAIN`, `USAGE_INVALID`, `DIFF_BASE_ENVIRONMENT_REUSED`, `DIFF_BASE_MIGRATED`, `DIFF_RENAMED_OR_UNKNOWN`, `DIFF_COVERAGE_INCOMPLETE`, `CHAPTER_SOURCES_UNASSIGNED`, and `CHAPTER_TOO_LARGE`.

## Command data schemas

See `src/toolkit/` and `src/toolkit/inspect.d.ts` for field types.

### Measure

`adg measure --help` lists source and trial options. Use distinct, unique elements. Read `baseline` and `bounds` (x,y,width,height at 1×). Alpha ≥ `--threshold` counts, including shadows. `gapPx` counts empty 8-neighbour steps. Touching and overlap both have zero gap. `aCoveredByB` and `bCoveredByA` estimate coverage from stacking samples and alpha. Check nulls and `limitations`.

`trials` translate B without reflow. Positive x/y move right/down. A sweep summarizes `trialCount` steps unless expanded. `firstNonOverlappingTrial` excludes detected clipping of B and permits contact. Pass `--expect=<fingerprint>` for `stale` on selection, viewport, threshold, layer or sampled order changes. Trial offsets are independent.

### Sculta

[Setup and example](../README.md#optional-3d-artwork). Check `png`, `glb`, `svg`, `diagnostics` and `observation.lint` even on success. The renderer includes all named parts. Use a fresh output directory without commas or `--force` to replace existing exports.

### Scene

```sh
adg scene list [id...] [--layer=<category>] [--file=<project-path>] --json
adg scene check [id...] [--layer=<category>] [--file=<project-path>] [--theme=both|light|dark|system] --json
adg scene render [id...] [--layer=<category>] [--file=<project-path>] [--theme=both|light|dark|system] [--out-dir=<dir>] --json
```

Omit IDs for all scenes. `--file` intersects IDs with exact project-relative `scene.sources` entries. Inspect transitive impact separately. Listing starts no preview.

List returns `{ scenes, legacyFrames, legacyChapters }` with normalized `id, title, layer, board, width, height, sources`. Check/render return `{ complete, themes, results, total, passed, failed }`. Rows contain `id, theme, status` (passed or failed), dimensions on success or scene/stage `error`. Check defaults to both themes without PNGs. Render defaults to system and adds `path` under `<output>/scenes` or `--out-dir` (`<id>-<theme>.png`). `RENDER_FAILED` exits 2. Cleanup errors may leave no partial results. Invalid metadata gives `CONFIG_INVALID`, unknown IDs `FRAME_NOT_FOUND`.

See the [provider protocol](design-toolkit.md#scenes). IDs and `legacyFrames: [{ source, frame, scene }]` aliases preserve identity.

`--layer` intersects ID and file filters. Defaults are layer `scenes` and board `Scenes`. Reclassification preserves `scenes/<id>.scene`.

`scene render --record` enables normal motion with pauses and a final one-second hold. It adds `videoPath` (30 fps WebM beside the PNG) and requires Playwright FFmpeg (`npx playwright@1.64.1 install ffmpeg`). Other renders and checks use reduced motion.

### Types

`adg types --json` regenerates `design/.adg/runtime.d.ts` and `design/.adg/assets.d.ts` and returns `{ project, design, changes, complete: true }`. Use it before typechecking a fresh checkout. It only writes those declarations and needs no browser.

### Render

`adg render [source...] [--frame=<name>] [--theme=system|light|dark|both] [--scale=<n>] [--out-dir=<dir>] [--impacted --base=<rev>] --json` returns `{ project, themes, captures, sourcesWithoutCaptures, complete }`. Explicit sources that register zero frames produce a `SOURCE_WITHOUT_CAPTURES` warning and a `{ source, reason, ownerIndex }` row. `ownerIndex` identifies the owning feature entry when available. Empty capture selections need no browser unless architecture sources need evaluation. Default theme is `system` (`Dark` on macOS dark mode, else `light`).

Use `adg render --scenes --json` to select the scene catalogue and return the scene capture shape. A project with both scenes and authored sources renders the authored sources by default. A scene-only project defaults to scenes.

### Diff

`adg diff --base=<rev> [--head=<rev>] [--impacted] [--theme=both|light|dark|system] --json` compares historical and current frames in an isolated base worktree; returns `data.review` (`changed`, `direct`, `inherited`, `groups`, `movePairs`, `sheet`) and per-frame verdicts. See [toolkit contract](design-toolkit.md#git-frame-diff) and [crop/part workflow](asset-rules.md#crop-and-part-frames).

### Review

[Frame and Git reviews](design-toolkit.md#review-handoff) return `{ path, format, bytes, frames, unpreviewed, expressiveFrames }`. Selections add `selection`, `counts.selected` and nullable per-frame `group` and `variant`. Diffs add `counts, groups, commits`. Build errors exit 2 with partial path and `failures`. See `adg review --help`.

HTML, embed and Scene reviews return `localUrl` or a `localUrlUnavailable: { code, message, next }` warning. For `HUB_NOT_RUNNING` start the Hub. For `PROJECT_NOT_REGISTERED` run `adg root scan`. For `OUTPUT_OUTSIDE_HUB_ROOT` use a supported path under `config.output`. Scenes default to `/p/<slug>/scene-review/`.

```sh
adg review [--scene=<id>... | --scenes] [--base=<rev> [--head=<rev>]] [--theme=both|light|dark|system] [--title=<text>] [--out=<file.html>] --json
```

Review Scenes separately from TSX. Mixed projects default to authored sources, Scene-only projects to Scenes. Offline screenshots use system theme or `--theme=both` for pairs. Omit base for current captures, add base for working-tree comparison and head for two revisions. `--layer` matches either endpoint.

Scene data is `{ schemaVersion: 1, kind: 'scene-review', project, path, reportPath, format: 'html', mode, complete, base, current, selection, themes, counts, scenes, comparisons, failures }` within v2. Modes are `selection` and `comparison`. Rows include IDs, theme, `classification: { before, after }`, sizes, image paths, pixel evidence and status (`selected`, `added`, `removed`, `changed`, `unchanged`, `viewport-changed`, `not-comparable`, `failed`). Missing catalogues cannot establish addition/removal. Complete runs exit 0 even with changes. Failures including cleanup exit 2 (`RENDER_FAILED`) with partial data. Check failures before sharing `data.path`.

### Task review

```sh
adg review --prototype=<file.html>... [--label=<name>...] [--title=<title>] [--viewport=<w>x<h>] [--scale=1|2] [--mode=screenshot|prototype] [--local | --out=<name.html>] [--theme=system|light|dark] --json
adg review --task=<file.json> [--mode=screenshot|prototype] [--local | --out=<name.html>] [--theme=system|light|dark] --json
adg review --recent [--local] --json
adg review --read=<file.html|hub-url> [--item=<id>] [--out-dir=<folder>] --json
adg review --read=<file.html|hub-url> [--item=<id>] --blind --out-dir=<folder> --json
adg review --read=<file.html|hub-url> [--item=<id>] --pixels=<x,y,width,height[,threshold]>... [--out-dir=<folder>] --json
```

Prototypes use isolated Chromium (1440×900), `<title>` or ordered labels. Live defaults keep HTML and thumbnails. Add `--scale=1|2` for PNGs or start on PNGs with `--mode=screenshot` (2× through 4,194,304 CSS pixels, else 1×). Control checks use CSS pixels. **导出当前画面** exports at 1–4× (8192 per edge, 16 MP).

Overview and zoom can show a matching script-free snapshot for a single unfocused, unrecorded prototype. Size mismatch, comparisons, loupe and exports use captured pixels.

For Codex annotations open **独立打开** or `data.items[i].standaloneUrls.proposal` in a fresh sandbox. Back returns to the local Hub task. `--read` accepts these URLs and supplies them for older local tasks.

Keep `config.output/task-<sha256>.html` immutable. `--out` supports offline use outside recent work. `--local` stores by project root under `ADG_STATE_DIR` for loopback only, outside registration, public listing and project history.

`--recent` scans the newest 96 default names for up to 12 `data.reviews` with proposal IDs, path, digest, optional local URL and pinned references. Matching titles with overlapping IDs or pinned sources fold revisions. Use `--recent --local` in the same root and state directory. Confirm the selection.

Refresh for the installed Hub viewer. It verifies digests and preserves IDs, media, notes, time links and references. Older tasks use PNGs or identical verified previews without executing prototypes. Named and unsupported files retain bundled controls. **查看设置 → 下载离线评审** or authorized `?download=1` returns original bytes. Sibling reports link to selected source items and retain media offline.

`--read` verifies local bytes by file or keyless Hub link without fetching. Returns `kind: "task-evidence"`, digest, title, summary, reference, position and ordered items. Links select item, role, view and time. Conflicting `--item` fails. Omit fragment and item for all. Legacy 16-digit names work.

`--out-dir` saves `files[role]` (prototype source, image, video, focus PNG and linked frame). Chromium extracts crops and `samples.path` at up to 12 `samples.timesMs` from position, markers, actions or regular intervals. Inspect warnings. ADG never runs extracted source.

#### Check controls during capture

New captures include `controlChecks` with `--json` under `data.items[].controlChecks[role]` (tasks/prototypes), `data.comparisons[]` (working Scenes) or `data.results[]` (Scene renders). Saved reads and imported images skip detection.

Check `tested` and `unmeasured` counts by kind, `limited` (partial scan), `unavailable` (failed scan) and `pageErrors` (uncaught error count). Findings give a PNG `rect` (x, y, width, height) and measurements.

- Controls report `deltaY` (second center minus first, positive down), `gap` (fields or LTR dropdown clearance) or `sizes` (adjacent icons) in pixels.
- `control-clipping` compares the layout `box` with the intersected `visibleBox` in capture-relative CSS pixels (x, y, width, height). It flags more than two pixels lost inside a clipping ancestor. It skips scroll cuts, masked shapes, explicit ellipsis, off-viewport controls and obscured centers.
- `glyph-contact` counts high-contrast `joinedRows` across adjacent Han glyphs in one horizontal HTML text node (24–256 px, negative tracking or stroke).
- `mark-overlap` samples `overlapPixels` shared by a raised outline and a larger neighbor in compact inline SVG.
- `missing-reference` groups visible SVG `use` elements by missing local ID with `occurrences` and the first SVG’s rectangle.

Hints leave exit status unchanged. Verify intent, layering, charts and unsupported content visually.

#### Inspect a saved render

Both reads preserve the report, return its digest and selected IDs and never run page code. They require at least one PNG. Check `items[].warnings` for missing images or measurement limits.

- `--blind --out-dir=images` returns `kind: "task-blind"`. Only the original PNGs appear in a new directory with random file names. Keep the mapping in `items[].files[role].image` private. Give a fresh reviewer just the images, after checking that their contents and metadata are safe to share. ADG adds no labels, sends nothing and leaves any identifying material inside the PNG intact.
- `--pixels=200,30,80,24` returns `kind: "task-pixels"`. Use integer x, y, width and height in original PNG pixels, measured from the top left. Repeat for related areas. Each edge can span up to 8192 pixels, with four million pixels total per image. `items[].pixels[role]` follows argument order. An out-of-bounds region gets a warning and no measurement. With `--out-dir`, `png` points to the crop. Regions up to 384×256 also include a nearest-neighbor 4× `zoom`.
- Regions containing transparency include `alpha.visiblePixels` (alpha > 0), `alpha.bounds` in original image coordinates and `alpha.clearance` to each edge of the requested region (left, top, right, bottom). A fully transparent region has null bounds and clearance. An opaque region omits `alpha`.

Use flat margins. `background` is median perimeter RGBA. Foreground differs in any channel by `threshold` (64, override 1–255 as fifth value). Occupied column runs form `bands` with absolute bounds and centers. `gapBefore` counts empty columns since the preceding band or region start. Inspect crops for faint edges, texture and intentional overlap.

#### Task input

Keep trusted task JSON and its inputs together. CLI paths resolve from the project root, media and review paths from the JSON directory. Local media require no TSX, provider, Git history or permanent assets. Check for sensitive content before sharing. Reports include all original media even when focused.

1. Show a direction. Give each candidate or state its own item.

```json
{
  "title": "Sign in",
  "summary": "Review the new input grouping and button feedback.",
  "items": [
    {
      "id": "sms",
      "title": "Enter a code",
      "proposal": { "prototype": "demo.html", "capture": { "html": "demo.html", "viewport": "1200x768" } }
    }
  ]
}
```

2. Keep the selected report. Pin its `data.path` and `data.sha256` in `reference` below. Set `approved` only to an item ID the user selected from that report. A missing proposal or mismatched digest fails before capture.

```json
{
  "title": "Sign in",
  "reference": { "review": "<path>", "sha256": "<sha256>" },
  "items": [
    {
      "id": "input",
      "group": "Selected design",
      "title": "Enter a code",
      "before": { "image": "old.png" },
      "approved": "sms",
      "implemented": { "scene": "login.code" },
      "focus": [120, 82, 200, 90],
      "note": "Compare the grouping and caret while editing."
    },
    { "id": "switch", "title": "Switch accounts", "implemented": { "image": "picker.png" } },
    { "id": "paste", "title": "Paste", "gap": "The fixture lacks clipboard access." }
  ]
}
```

- Optional project-relative `files` returns omitted registered scenes in `data.scope.candidates` and `unmappedFiles`. Matches are exact `scene.sources` only. Inspect callers separately. Candidates stay outside the report.
- Supply a title and ordered, nonempty items with titles and unique IDs (`[a-z0-9][a-z0-9_-]*`). `group` collects adjacent items. `labels` names roles. Use `note` for context, `issue` for problems and `gap` for missing evidence. Each item needs evidence or a gap. Link with `#<id>`.
- `before`, `proposal` and `implemented` accept PNG or static WebP `image`, MP4/WebM `video` and standalone HTML `prototype`. Use trusted inline scripts. The sandbox blocks Hub origin access, external dependencies and form submissions. Project `scene` supplies PNG and optional WebM. Avoid duplicate media. Choose either proposal or approved per item.
- `capture` takes a loopback HTTP(S) `url` or self-contained `html` under the task directory, optional `viewport` (1440x900, sides 1–4096), `scale` (1 or 2, default 1), `locale` (en-US), [actions](design-toolkit.md#scenes) and `ready.selector`. Use trusted apps and synthetic inputs. Cross-origin requests and WebSockets are blocked. Pair with `prototype` for interaction. Excludes `scene`, `image` and `video`.
- Static WebP inputs are decoded offline by Chromium and stored as transparent-capable PNGs. Each WebP is limited to 64 MiB, 8192 px per edge and 16,777,216 pixels. PNG imports retain the original bytes.
- `focus: [x,y,width,height]` highlights an area of the original media. For moved details, pass separate rectangles, e.g. `"focus":{"approved":[10,10,200,80],"implemented":[20,30,200,80]}`. Compare at the same scale by default. Slide between equal-sized images with the same crop or full view. The original PNG controls keep full resolution.
- When timing matters, `record: true` on a `capture` or `scene` adds WebM. Captures expose viewport, locale, theme and operation names. Recorded marks carry measured `atMs` and optional click `downMs`. A wait marks completion. Steps without an observed input can lack marks. Optional item `markers` such as `[{"atMs":300,"label":"Press"}]` supply increasing integer milliseconds on the common timeline. Replay keeps the recordings' original time.
- `data.kind` is `task-review`. Each item lists evidence kinds, captures, available links, selected source ID (`selectedFrom`) and `attention`. Inspect `issue`, `gap`, missing implementation, image or recording, and mismatched size, environment, actions or timing. A paired design and implementation with equal-sized PNGs includes full-frame pixel counts and a heatmap. Automatic differences and successful generation never grant approval.

### Acceptance gallery

Use the ADG project root (`GALLERY_PROJECT_INVALID`). Reads need no browser or AAL.

- `adg gallery list --json` follows `--recent` in `config.output`. Each `data.reviews[]` has `sha256,title,summary?,updatedAt,items` (count). Add `--thumbnails` for `thumbnail` data URLs. Full SHA selects folded revisions too.
- `adg gallery export <sha256> --json` verifies the file (`GALLERY_REVIEW_INVALID`). Data v1 has digest, title, optional summary, reference SHA, thumbnail and ordered items with id, title, note, issue, gap, group, selectedFrom, labels, focus and markers. Sides carry only PNG/WebP and MP4/WebM data URLs. A missing capture adds a gap if another side is visible. For `GALLERY_MEDIA_MISSING`, recapture with `--scale=1`.

```sh
printf '%s\n' '{"version":"4.4.1"}' | adg gallery submit "$sha256" --project=client --stdin --confirm --json
```

Submit shares the snapshot with AAL project testers without requiring a Hub. Optional fields are title, focus and assignee. Here `--state-dir` selects AAL state. On `AAL_FAILED` with `data.aalCode: "CONFLICT"`, use `error.next` to read the existing card.

`adg gallery status --json` returns `{enabled,port,publicOrigin,projects:[{slug,path}]}`. Keep paths local. `adg gallery connect --port=4320 --confirm` enables guest forwarding to local AAL (1024–65535) and a local Hub owner link. `adg gallery disconnect --confirm` disables both (default). Refresh the Review after changing the setting. Remote owners get a CLI hint in settings. These commands use ADG `--state-dir` (`GALLERY_CONFIG_INVALID`). Keep `/gallery/guest?project=…#invite=…` links private.

### Owner

`adg owner <path...> [--line=<n>] [--symbol=<name>] --json` resolves ranked owning design sources, parts, host frames, tokens, and ambiguity diagnostics from [implementation.json](design-toolkit.md#implementation-mappings) and static imports.

#### Owner diagnostics and exits

Empty, stale, or ambiguous observations exit `0` with diagnostics and recovery `argv`; missing input paths or invalid `--line`/`--symbol` combinations exit `2` (`USAGE_INVALID` / `SOURCE_NOT_FOUND`).

### Impact

`adg impact --base=<rev> --json` returns compact grouped proof metadata (`sources`, `frames`, `tokens`, `mappings`, `coverage`, `reasons`) for Git changes without rendering.

### Check

`adg check [--read-only] [--inventory] [--source-only] [--impacted --base=<rev>] [--transitions] --json` returns `{ project, readOnly, complete, impact, sources, summary, findings, proposed }`. Policy settings under [compare fixture coverage](design-toolkit.md#compare-fixture-coverage) control missing-fixture severity.

Use `adg check --inventory --json` for a whole-project, read-only audit. It adds `data.inventory` when source builds succeed. Narrowed source, motion-only and impact checks cannot supply complete usage.

- `summary` counts TSX entries and internal files separately. Bindings include transitions (null without a map). Check `findings` for invalid mappings.
- `sources` lists direct design imports in `importedBy`, frame counts, active implementation files and other sources whose frames rendered each exported part. `supports` lists regular files under `art/` and `fixtures/` with project-relative paths, byte sizes, SHA-256 and observed TSX build dependencies. Hidden files, symlinks and dependency directories are skipped. `artworkGroups` lists sibling formats sharing a filename stem, such as `object.blend` and `object.webp`. Grouping checks names only.
- `summary.organization` and each source count primary and contextual frames, local variants and samples. Fixtures overlap those counts. `candidates.variantSets` suggests same-host frames sharing local owners.
- `candidates` includes byte-identical supporting files, files outside the observed build, disconnected internal imports, features with one internal file, components seen in fewer than two higher-level feature groups, and entries without direct bindings (null without a map). Feature names are relative to the design root. Review runtime calls, type imports, generators, motion, child mappings and history before consolidation. Candidates do not change the check result.

A full check also validates registered scenes in both themes and adds `data.sceneChecks`, including results when a source check completed with findings. A capture failure makes the overall check incomplete (`CHECK_FAILED`); direct scene checks use `RENDER_FAILED`. Project-level `sources: []` allows a project without design TSX to retain scene checks.

### Compare

`adg compare --json` returns per-frame text deltas (`COMPARE_FAILED`, exit 1 when complete with differences). Reports default to `<output>/compare`. `--out-dir` accepts project-relative or absolute paths. Each row includes `controlChecks.design` and `controlChecks.implementation` for clipping, even with `--no-screenshots`. `attention[]` codes and messages flag size mismatch, one empty side, unsettled rendering, unavailable checks or possible clipping. Notes leave thresholds and exit status unchanged.

## Secrets & stability

- Never emit hub keys, auth headers, or credentials in `next` actions, logs, or normal command output (only explicit `serve --print-key` / `--rotate-key`).
- Schema version 2 fields are additive; breaking changes increment `schemaVersion`.

## Comments

Run from the project directory (`--state-dir` selects the viewer/hub state root). `adg comments list|read|reply|resolve --json` manages comment threads pinned to `element`, `frame`, `source`, `chapter` or `scene` anchors (`id`, `number`, `status`, `anchor`, `target`, `revision`, `messages`, `link`). Lists return `data: { threads }`; detail/mutations return `data: { thread }` (unknown thread exits 2 with `COMMENT_NOT_FOUND`).

HTTP routes: `GET api/comments`, `GET api/comments?id=<id>`, and `POST api/comments` (`action`: `create|reply|edit|delete|delete-thread|move|resolve|reopen`), emitting `comments` events on the viewer SSE stream and proxied by the hub under existing auth.

Scene comments use `kind: 'scene'`, the stable scene ID in `scene` and `frame`, a virtual `source: 'scenes/<id>.scene'` and normalized coordinates. The anchor records pixel viewport dimensions. A changed viewport is `changed` and a missing scene is `gone`.

### Comment migration

`adg comments migrate [--apply] [--state-dir=<path>] --json` defaults to a read-only plan. It reads explicit `sceneProvider.legacyFrames: [{ source, frame, scene }]` aliases; `source` is exact and project-relative, `frame` exact, `scene` registered. It does not infer aliases from `scene.sources` or basenames.

Returns `{ applied, total, planned, migrated, alreadyScene, changes, skipped, backup }`. Apply re-plans under the writer lock, preserves original bytes in a backup before atomic replacement, retains `legacyAnchor` and thread identity/history, and converts only uniquely mapped frame anchors to stable `kind: 'scene'`/`scene` anchors. Legacy element anchors are always preserved and skipped with `element-requires-remap`, including when their source/frame is mapped; neither their coordinates nor DOM identities are transferred to screenshots. Explicit remapping remains separate. Already-migrated anchors are skipped. Unsupported, unmapped, ambiguous or invalid-point rows remain reported/preserved. Verify old frame URLs and migrated links in the viewer. A dry run does not create a state store. This operation is separate from `adg migrate` and `adg service migrate`.

Migration also plans `scene-classification` updates and explicit `legacyChapters` moves (`chapter-classification`), preserving viewport and history. Split chapters without mappings are skipped as `chapter-requires-remap`. Scene context reports the current category and chapter by ID.

### Skill

`adg skill [list] --json`, `adg skill path [name] --json`, and `adg skill install (--target=codex|claude-code|antigravity|cursor|agents | --dir=<path>) [name...] --json` manage bundled skills without project config discovery.
