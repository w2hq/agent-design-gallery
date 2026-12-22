# Agent Design Gallery

Review a product change with your coding agent in one link. Try a working prototype, compare the selected design with the actual UI and share the exact state that needs attention. Use the Hub to resume recent work and the viewer to explore real application scenes or TSX frames.

```sh
npm install -g @whzxc/agent-design-gallery
adg /path/to/design
```

Requires Node.js 22 or newer. Installation starts without a build step. TSX builds never load Chromium. Architecture builds use the bundled Playwright dependency to measure labels in Chromium, including in the viewer and hub. Each build worker starts one browser lazily, reuses it, and closes it after 30 seconds idle or on worker retirement. Browser toolkit commands also use Chromium; `check` and `render` share their existing browser with architecture measurement.

`adg` opens a loopback server in your default browser. Use `--no-open` to print its URL, `--port 5200` to select a port, or omit the directory to use the current project. Stop the server with Ctrl+C.

## Try a design

With a running Hub (`adg serve`), run this in a folder containing a trusted, self-contained HTML prototype. Nothing needs to be added to the product repository.

```sh
adg review --prototype=demo.html --local
```

To share an offline review, bundle each self-contained HTML prototype in one file.

```sh
adg review --prototype=demo.html --prototype=alternative.html --out=review.html
```

Reviews open directly in the prototype. Select a thumbnail to switch designs. Press B to move the thumbnails between the sidebar and the bottom strip. Switching keeps your input until reload. Use **重新开始** to reset the active prototype.

Choose **导出当前画面** and a scale to save the current view as a PNG. The viewer renders the live document locally, including form values and canvas images. Embedded bitmaps retain their original detail. Use synthetic data.

The default file contains the prototypes and small thumbnails. Add `--mode=screenshot` to start on captured images or `--scale=1` or `--scale=2` to keep full PNGs for pixel checks.

For a registered project, omit `--local` to include the review on its Hub. A fresh agent can recover the exact report from a link or find it in recent work.

```sh
adg review --recent --json
adg review --read="$link" --out-dir=./evidence --json
```

When a direction has been chosen, keep the selected version and inspect the real flow. [Task reviews](docs/agent-interface.md#task-review) can put the original, the selected design and the implementation together with connected states, open issues and gaps. A small change may only need a focused scene or frame review.

Use the capture command’s JSON to [inspect control geometry and artwork](docs/agent-interface.md#check-controls-during-capture). Look for alignment, spacing, touching letters, unresolved SVG references and page errors.

For [a second look](docs/agent-interface.md#inspect-a-saved-render), add `--blind` to the read command above to export just the original PNGs under neutral names. To measure a detail, use `--pixels=x,y,width,height` in a separate read. This works on saved renders without adding anything to the prototype.

## Measure a composition

Try moving a sticker away from a title in a trusted, self-contained HTML sketch. Each selector should match one element.

```sh
adg measure --prototype=poster.html --a=".title" --b=".sticker" --sweep=1,0,32 --json
```

Read the original overlap and the first tested shift that clears it. The trials translate the sticker's rendered pixels in memory. Check the real layout after editing. [Measure a TSX frame or scene](docs/agent-interface.md#measure) the same way.

For a TSX frame, replace `--prototype=poster.html` with `surfaces/card.tsx --frame=default`. For a registered scene use `--scene=orders.ready`. Keep the viewport within four million pixels. Use `--a-hide` or `--b-hide` with a CSS selector to omit details from just one layer, such as the paper behind lettering. The default alpha cutoff is 32 out of 255. An opaque image counts as a solid rectangle.

Use repeated `--shift=dx,dy` to try specific positions. A sweep tries successive multiples of a step (up to 64 trials within ±8192 px per axis). It reports both sides of each change in relation or clipping. Add `--expand` for every step. Check the gap if the objects should stay apart.

## Optional 3D artwork

Install [Sculta](https://github.com/wrong-nebula/sculta) separately for procedural models. Other ADG commands work without it.

```sh
npm install -g sculta-3d@0.4.6
adg sculta design/art/case.sculta --view=iso --size=512 --out-dir=previews --json
```

Use trusted inputs. ADG runs `sculta` on PATH or the executable or Node `.mjs` file given by `--bin`. For local mesh imports use a native CLI with filesystem access. The npm CLI above disables those imports.

Check the diagnostics for intersections. Use the PNG preview in a frame, the GLB model for 3D work and the SVG for a technical drawing. Keep useful exports beside the editable source under `design/art/` with the same stem to group them in `adg check --inventory --read-only`.

## Agent skills

ADG ships agent-first skills for Codex, Claude Code, Antigravity, Cursor and other coding agents:

- `adg-setup` ([skills/adg-setup/SKILL.md](skills/adg-setup/SKILL.md)): install ADG, initialize a greenfield or existing UI codebase without `design/`, split UI into ADG layers, audit/govern an existing library, and adopt motion coverage.
- `adg-design` ([skills/adg-design/SKILL.md](skills/adg-design/SKILL.md)): explore directions, hand off one review, recover the selected version, verify product behavior and maintain project-owned sources.

To have a local agent onboard a repository before installing skills:

> Set up ADG for this repository. Follow https://raw.githubusercontent.com/w2hq/agent-design-gallery/main/skills/adg-setup/SKILL.md

Once `adg` is installed globally, install the bundled skills directly:

```sh
adg skill list
adg skill install --target=codex         # or claude-code, antigravity, cursor, agents
adg skill install --dir=.agents/skills   # or any custom / project-local skills directory
```

## Migrate an existing installation

Install the new package, then run these one-time commands:

```sh
adg migrate /path/to/project
adg service migrate
```

`adg migrate [project]` defaults to the current directory. It renames `sdg.config.mjs`, `.js` or `.ts` to
`adg.config.*`, rewrites design-source imports from `sdg` (including runtime subpaths and `sdg:self`) to `adg`,
updates design editor paths and `.sdg/` entries in the project's `.gitignore` files, deletes the old generated
`design/.sdg/` directory and regenerates `design/.adg/` (using the configured design directory). It prints each
change and is safe to repeat. When both config names exist, it refuses before changing files. Normal commands
finding only an old current-project config stop with guidance to run `adg migrate`. `diff` migrates a legacy base inside its disposable historical tree and reports the change.

On macOS, `adg service migrate` stops `org.svg-design-gallery.hub`, moves its entire state directory from
`svg-design-gallery` to `agent-design-gallery`, and replaces the LaunchAgent with `org.agent-design-gallery.hub`
using the current Node and CLI paths and the previous port. It resolves the source from the old LaunchAgent's
`--state-dir`, or `$XDG_STATE_HOME/svg-design-gallery` (default `~/.local/state/svg-design-gallery`). The destination
is `~/.agent-design-gallery` by default; `--state-dir` selects a different destination. It refuses an
existing target directory or new LaunchAgent. It prints steps and then lists other LaunchAgents still referencing
the old state path without editing them or printing keys. Registry, preferences, caches and logs move together.
The stored key prefix changes to `adg_`; update browser access with the new key through `adg serve --print-key`.

## Viewer controls

Drag or scroll to pan. Pinch, or hold Control/Command while scrolling, to zoom around the pointer. Click a frame to select its variant; double-click or press Enter to focus it. Hover an exported component inside a frame to outline its root, then click to inspect its source and export. Arrow keys pan; +/− zoom; 0 fits all; 1 sets the canvas to 100% around the usable canvas center. Escape clears the selection (or closes the current search, dialog or menu). Back returns to the previous selection and camera.

The top toolbar groups the project picker and Contents, scope tabs, then search and review tools. Use the lower zoom slider for precise adjustments and `[` or `]` for adjacent frames of the selected source. **Tokens** appears first when the project provides a token file. A clean project URL opens the first nonempty design layer, normally **Components**. Use the tabs to switch layers or choose **All designs**. Contents starts closed and opens over the canvas. Asset search opens Contents with matches from the current scope and offers **Search All designs** when a scoped search has no matches. Click a group or asset name to focus it, or use its trailing **Render only** action to open it independently; an isolated-scope pill in the top bar exits back to the layer in one click. An isolated asset lists its frames in Contents. Search and Fit all work within the current scope. Back restores the previous scope, selection and camera.

Path links locate a selection within its design hierarchy. Query links open an independent layer, group, source, or frame. Copy the viewer URL to share its current view, or use `adg link` to generate either form for a specific target.

## Share a design update

Use `adg review --task=task.json --json` for a focused acceptance pass and open `data.localUrl`. Use the directory to jump to a finding. Drag the divider on matching screenshots or press Z to inspect a detail across views. Press F for focus mode and ? for more keys. Copy the displayed comparison from the toolbar, or use the individual PNG controls for original screenshots. Hold Option or Alt when copying the current view to download it.

For a registered Hub task review, choose **分享** to create a link for 1 hour, 24 hours, 3 days or 7 days. Anyone with the link can open every item and prototype in that batch without the Hub key. The link starts at the current item. Other batches and projects stay private. Check the whole batch before sharing. Use **管理链接** to copy a link again without extending its lifetime or revoke it individually. Revocation blocks new requests immediately. Visitors may retain content they already received. **复制内部链接** keeps the usual Hub access requirements. Offline and `--local` reviews retain the original copy action.

To share a review of changes in Git, choose a comparison below.

```sh
adg review --base=<rev> --json
adg review --base=<rev> --head=<rev> --no-difference --json
adg review --commit=<rev1> --commit=<rev2> --no-difference --json
adg review --base=<rev> --format=png --json
```

Choose the task's starting commit and share the artifact at `data.path`. Pass `--head=<rev>` to compare two Git commits without reading the working tree, or pass repeatable `--commit=<rev>` to review selected commits (each compared against its first parent and grouped into one review page). The default HTML opens offline and supports enlargement, live Light/Dark switching, and board links. Use PNG for a static summary in clients such as Antigravity. The current system theme is the default. Use `--viewer-url` to point HTML links at a different hub, or `--exact` to compare every frame scheduled by impact analysis. See the [review handoff workflow](docs/design-toolkit.md#review-handoff).

Every command accepts `--json`: finite commands return one versioned envelope, while foreground `open`/`serve` stream NDJSON events. `render` PNGs are in `data.captures`, with CSS and PNG pixel dimensions. See the [agent CLI interface](docs/agent-interface.md) for schemas, exits and recovery actions.

The rightmost toolbar button opens the Inspector for the selected node. It starts closed and overlays the canvas. It follows the selection and shows source path, frame name, dimensions, frames, and discovered **Uses** / **Used by** relationships. Indirect relationships are muted with their shortest `via` path. Click a relationship to focus the source, or to open it by itself when outside the current scope. An element selection shows its owning export and matching frames from the current scope. `GET /relationships` explicitly computes the complete direct graph as JSON, keyed by source path with `uses` and `usedBy` arrays.

Click a canvas source or frame title to select it and copy its name. The copy icon copies without changing the selection and appears on hover or keyboard focus. Section titles also copy their names. Enter and Space activate a focused title. A check confirms a successful copy for 1.2 seconds. The inspector has separate source-path and frame-name copy controls.

**More** opens Fullscreen, System/Light/Dark theme choices, canvas background choices, **Arrange current group**, and **Keyboard shortcuts** (also available with ?).

The bottom zoom bar holds Back, zoom out, the zoom menu, zoom in, Fit, and Minimap. The zoom menu offers Fit all, Fit group, Fit selection, and Zoom to 100%. Fit uses the selected frame or element, source, or current group. The minimap moves the camera when clicked. The inspector lists forms or frames with their geometric sizes and notes.



## Sources and layout

Start an open direction with a quick visual. For everyday changes, locate the existing part and its consumers, reuse it and verify the affected states. Keep bindings and reusable assets current. A TSX composition and a runtime Scene can serve different purposes in the same feature. See [source tracks](docs/asset-rules.md#source-tracks).

For a read-only library audit, use `adg check --inventory --json`. It reports which designs use each part, linked product files and supporting artwork. Verify cleanup candidates against runtime consumers before removing anything.

Build Gallery entries from authored views and local states. For repeatable runtime checks, optionally register a [scene provider](docs/design-toolkit.md#scenes). A [Compare fixture](docs/design-toolkit.md#compare) can reference one of its IDs. Captures run in an isolated worker. The stable `scenes/<id>.scene` links still open the captured UI.

```sh
adg scene list --json
adg scene check --json
adg render --scenes --json
adg review --scenes --base=<rev> --json
```

In a mixed project, render and review use design sources by default. Use `--scenes` for runtime evidence. A whole-project check validates both tracks. See [comment migration](docs/design-toolkit.md#scene-comments-and-migration) for retired frame and chapter links.

Design sources are TSX files directly in `design/components/`, `design/modules/` and `design/surfaces/`. Default discovery also includes `design/studies/` once it contains a direct TSX study; explicit `sources` lists remain unchanged. Fixtures and artwork stay in their supporting directories. Import `Frame` and `Icon` from `adg`, export reusable component functions, and default-export a function returning the declared frames. JSX builds static HTML and inline SVG without React or browser scripts. Tailwind v4 utilities resolve through the project's `design/tokens.css`; light and dark are selected by the document's `data-theme`.

ADG 0.16 reads version 1 `*.motion.json` sidecars beside TSX frame sources. Use `adg check --read-only --transitions --json` to validate the graph and `adg inspect --transition=<id> --explain --json` to inspect timing and identity pairs. CSS motion in existing frames warns by default; `check.strictMotion` opts into enforcement. See [frame transitions](docs/design-toolkit.md#frame-transitions).

Choose the **Tokens** tab to inspect the current project's `design/tokens.css`. The Tokens board presents paired light/dark colour swatches, typography, shape, elevation, sizing and motion samples, with click-to-copy token names and a top-bar toggle to switch to the list view. Typing in search filters the list view directly and returns to the board when cleared. Share `?scope=tokens` to open the board directly.

Follow the [design asset rules](docs/asset-rules.md) for placement, ownership, states, frame names, fidelity, lifecycle and studies. The [adoption guide](docs/asset-rules.md#adopting-an-existing-project) covers inventory, a read-only audit with `file / problem / suggested fix` findings, check-decided governance steps, the implementation checks a consumer adds, and the mappings/governance each consumer keeps locally. `sources` orders production layers from lower to higher; `check` reports upward imports. Set `check: { importDirection: false }` to opt out of that lint while keeping frame checks.

Each chapter is one board at any height, including in the Surfaces layer. Each source is a section with its declared frames in order, shown at their rendered sizes on captioned wells in a 12-column grid. Boards start at 1680px wide and grow for wider specimens. Headers, source labels, frame names, notes and proposal markers scale with the camera.

Legacy SVGs remain browsable with their existing geometric crops and relative embedded artwork. Files without declarations keep a whole-file preview. New toolkit commands accept TSX only; an SVG directly in `design/components/` or `design/surfaces/` must be converted. Imported SVG artwork belongs in `design/art/`; PNG, JPEG and WebP imports become data URLs. Add `?url` to an import under `design/art/` to embed any file as a data URL, including self-contained SVG previews.

Boards flow in chapter order into the shortest column, using the leftmost column on ties. Column count targets a 16:10 layer band, with 240px between columns and boards and 480px between layers. Saving a source refreshes its board and moves boards below it in the same column by its height change while keeping the camera. **Arrange current group** recomputes column assignment.

Files group by directory unless `gallery.json` supplies chapters, with each title naming a board and each listed source becoming a section in order. Entries must identify configured source entries, including a module folder's `index.tsx`:

```json
{
  "groups": [
    { "title": "Controls", "assets": ["components/button.tsx", "components/field.tsx"] },
    { "title": "Settings", "assets": ["surfaces/settings.tsx"] }
  ]
}
```

Unlisted sources form directory chapters. A mixed-layer group splits into a same-titled chapter in each layer view; keep project groups within one layer. A module folder shows its `index.tsx` under the feature directory name. Projects own their TSX sources, artwork, tokens, configuration and Git history. Preferences stay in `~/.agent-design-gallery/state.json`; `--state-dir` isolates them. Refreshing or reopening a directory restores its camera and selection. Source labels show modification times.

Comments are threads pinned to frames, elements, sources, or chapters in the viewer; agents list, read, reply, and resolve them via `adg comments` (see the [comments CLI contract](docs/agent-interface.md#comments)). Open a frame from the standalone review to discuss it on the board.

## Design toolkit

Run commands from inside the project:

```sh
adg init
adg check
adg render surfaces/example --frame=default --scale=2
adg check --read-only
adg diff --base=HEAD --json
adg owner --file=ui/controls.tsx --symbol=Button --json
adg owner --text="Save changes" --locale=en --json
adg impact --source=design/components/badge.tsx --part=Badge --json
adg impact --token=--accent --json
adg impact --base=HEAD --json
adg render --impacted --base=HEAD --json
adg check --impacted --base=HEAD --read-only --json
adg diff --base=HEAD --impacted --json
```

`init` creates tokens, components/modules/surfaces, fixtures/art, editor configuration and ignore entries. A fresh library gets one `example.tsx` per production layer, composed downward with shared fixture data; existing libraries receive no demo sources. Existing authored files are preserved, declarations are refreshed, and missing ignore entries are appended. Starter configuration requires ADG 0.5.0 or newer. `check --read-only` skips declarations and build files for an audit. Projects do not install ADG as a dependency.

Builds produce standalone HTML and renders default to the system theme (`<frame>-<theme>.png`, or both `-light.png` and `-dark.png` with `--theme=both`) under `output/design/<source>/`. After configuring an implementation adapter and frame fixture/capture, use `adg compare <source> --frame=<name>` or `adg compare --all`. Flags override Frame capture props; `--all` writes a linked HTML index and `summary.json` under `output/design/compare/`. `sync` and `measure` have been removed.

`adg diff --base=<rev>` overwrites `<configured output>/diff` and writes a self-contained
`index.html` review page, per-frame/theme before, after and difference PNGs, plus
`report.json` for Git and working-tree sources, including added/removed frames. `index.html`
shows the `added`, `removed`, `moved` and `changed` frame counts (`data.review`) at the top, followed
by each affected frame in both themes with before, after and difference side by side. Existing
frames require exact pixels and size. New part Frames can declare `parent` and use
consumer `diff.thresholds`; a `structural` batch requires full existing-frame coverage
in both themes. Exit 0 is `identical`/`structural`, 1 is completed `changed`, and 2 is
incomplete execution. See [parts and classifier limits](docs/design-toolkit.md#git-frame-diff)
and the [JSON contract](docs/agent-interface.md#diff).

`adg owner` looks up design sources, parts, frames and tokens from an implementation
file/directory/glob, rendered text, absolute CSS color or token name. File lookup uses
optional [implementation.json mappings](docs/design-toolkit.md#implementation-mappings).
Text answers include literal-search `authoredIn` copy locations; token references remain
separate from computed paint. Both themes are searched by default. Broad color/token
answers can be around 100 KB; read `owners` first and narrow with `--theme`. See the
[owner JSON contract](docs/agent-interface.md#owner) for ranks, evidence and diagnostics.

`adg impact` lists conservative direct/transitive frame candidates from sources, parts, tokens,
implementation mappings or exact Git endpoints. It uses emitted provenance and lexical token
reachability, with compact optional `--explain` witnesses. Equal theme records and same-source frame records are grouped; noncandidates are counted.
Git queries freshly materialize both endpoints and prove equivalent closed rendering inputs for
this operation. Hypothetical queries remain candidate lookups. `render`, `check` and `diff` accept `--impacted --base=<rev>`;
check reports skipped evaluations as `not_checked` with partial coverage, while unqualified both-theme
diff counts fresh proofs. Query stdout cannot authorize a later skip. Architecture `render --base`
produces proposal overlays; `render --impacted --base` captures plain current frames. Zero-job runs
report zero work. See the [impact contract](docs/agent-interface.md#impact).

See the [toolkit contract](docs/design-toolkit.md) for source format and compare adapters, and the [changelog](CHANGELOG.md) for version changes. Node.js executes design modules at build time; open sources you trust.

## Architecture sources

ADG discovers Mermaid `.mmd` files recursively under the project-root `arch/` directory.
They appear in the Arch scope alongside UI sources, with one `default` frame per diagram.
Set `arch: 'architecture'` or `arch: false` in the project config to change discovery.
Project tokens paint both themes; an optional adjacent `.md` supplies Inspector notes,
code owners and status. Pele is pinned to 1.12.0.

```sh
adg open . --asset=arch/system-map.mmd
adg check arch/system-map.mmd --read-only
adg render arch/system-map.mmd --theme=both --json
adg open . --asset=arch/system-map.mmd --base=HEAD
```

See [architecture source format](docs/design-toolkit.md#architecture-sources) for the
semantic vocabulary, sidecar grammar and checks.

## Development

```sh
npm ci
npm start -- /path/to/design --no-open
```

Run `npm run check` and `npm run build` and accept affected behavior through real interfaces before pushing, following the [Home verification rule](https://github.com/whzxc/home/blob/main/agents/global.md#verification).

The development server serves the checked-in frontend and `design/tokens.css` directly. A globally installed server serves its installed package; repository edits and Git commits do not update that installation. Reload after static frontend edits. Restart after server/toolkit edits or changes to the viewer cache-context scripts (`public/assets.js`, `frame-identity.js`, `layout.js`, `selection.js`, `arrangement.js`, `arrangement-worker.js`), whose combined hash identifies the viewer cache context. `npm pack` copies the shared viewer tokens into the packaged browser files. No frontend framework is required.

After a completed runtime or dependency milestone passes its relevant checks and required design approvals, maintainers update the global installation and verify the deployed viewer as part of delivery. Follow [AGENTS.md](AGENTS.md) for packing, installation, restart conditions and endpoint verification. Documentation-only, test-only and fixture-only commits skip this update.

Maintainers publish releases through [GitHub Actions](https://github.com/w2hq/agent-design-gallery/actions/workflows/publish.yml) using npm trusted publishing (see [AGENTS.md](AGENTS.md)). Local milestone updates can install a tarball without publishing or changing the package version.

ARC's MIT-licensed gallery is the starting point; the MIT license and Lucide/Feather icon notices are retained in `LICENSE`.

## Resident hub

`adg open <dir>` stays independent: no registry or hub is required, and the port is random by default. It accepts a design directory or a configured project root. The browser is read-only apart from viewer preferences. Select directories from the CLI; the browser has no reveal action.

```sh
adg root add ~/Developer --depth 2
adg root list
adg root scan                 # Explicit rescan of registered roots
adg root scan ~/Developer
adg root remove ~/Developer
adg serve --port 4310
```

Root commands output JSON. `--state-dir <path>` isolates registry and preferences. Scans run on add and explicit CLI/web rescan only. Depth defaults to 2 and accepts 0–3; hidden directories, node_modules, symlinks and Git worktrees (`.git` is a file) are skipped. Only directories containing `adg.config.mjs`, `.js` or `.ts` are projects. TypeScript configs load through esbuild.

The hub binds 127.0.0.1. `GET /api/projects` returns name, path, design directory, stable slug and `/p/<slug>/` route, branch, short HEAD, last design commit time and dirty flag, source count and version compatibility. `frameCount` is null until an active viewer has built every source, then reports the exact count. Config errors are returned per project. `GET /api/roots` lists roots; `POST /api/rescan` rescans registered roots with no path input. Project viewers start on demand and stop after five idle minutes; an open SSE stream keeps a viewer active. The hub home lists registered projects and live instances, adding instant search once five or more destinations exist.

### Access keys and instances

The hub creates `hub.key` in its state directory on first start with mode 0600. Direct-local data requests are exempt: Host must be localhost, 127.0.0.1 or ::1, with no Forwarded or X-Forwarded-* header present. The peer IP is never used for this decision.

```sh
adg serve --print-key                 # Print the current key and exit
adg serve --rotate-key                # Replace the key and exit
adg serve --rotate-key --print-key    # Replace and print it
```

Rotation applies to new requests in a running hub immediately. Existing streams end when disconnected. Open the hub or a canonical viewer URL with `?key=adg_...` once, or paste the key (or `?key=` URL) directly into the 401 access card: the public HTML/JS shell stores the key in localStorage (`adg-key`) and removes any URL parameter using history.replaceState. There is no cookie or authentication redirect. Shells contain no project data. Data requests use `Authorization: Bearer <key>`; the server also accepts `X-ADG-Key` and `?key=`. SSE uses a query key. Frames, SVGs and artwork are fetched with headers and become self-contained blob/data previews. Missing or invalid credentials return JSON 401 and the shell shows the 401 key-entry card.

`adg open` registers itself in `<state>/instances/<id>.json` and removes its record on exit, independently of whether a hub is running. `GET /api/health` returns `{ id, capabilities: { keyAuth: 1 } }`. `GET /api/instances` checks PID liveness and the health ID, pruning dead or mismatched records. An alive PID with missing health or a viewer without the key-auth capability remains listed as not proxyable. Records include pid, port, directory, project name, branch, worktree flag, start time and ADG version.

Close a verified live instance from its row on the hub home or in the project switcher. Closing the current viewer returns to the hub home. The switcher shows the instance's port to distinguish viewers with the same name. `POST /api/instances/<id>/stop` rechecks the registered instance before asking its process to shut down.

`/i/<id>/` streams from that instance's own server, including its viewer runtime and SSE. The hub serves the project switcher and its instance controls for both prefixed routes. Public shell requests pass through without data; every proxied data request is authenticated before forwarding, then Authorization, X-ADG-Key, query key, cookies and forwarded headers are removed upstream. Relative viewer URLs preserve `/p/<slug>/` and `/i/<id>/`. Browser writes through either prefix are limited to viewer preferences and derived cache data.

### nginx

Keep the listener on loopback and terminate remote HTTPS at nginx. Preserve the original Host, the full URI prefixes and all query parameters. nginx must set forwarded headers on **every** request, including requests whose original Host is localhost: this prevents the direct-local exemption through a local proxy. Supply the following in a root location:

```nginx
location / {
    proxy_pass http://127.0.0.1:4310;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Forwarded "";
    proxy_set_header Authorization $http_authorization;
    proxy_set_header X-ADG-Key $http_x_adg_key;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
}
```

The proxy_pass has no URI suffix; do not strip `/p/<slug>/` or `/i/<id>/`. Disable SSE buffering and caching. Avoid logging query strings or key headers: the initial URL and SSE carry the key. Cookies are not used.


### macOS resident service

```sh
adg service install [--port 4310] [--state-dir /absolute/state/path] [--public-origin https://design.example.com]
adg service status
adg service logs
adg service uninstall
```

The LaunchAgent `org.agent-design-gallery.hub` starts the resident hub at login with RunAtLoad and keeps it running with KeepAlive. It binds loopback and uses the same registry/key and auth contract as `adg serve`. Installation records absolute Node and CLI paths in `~/Library/LaunchAgents/org.agent-design-gallery.hub.plist`, so launchd needs no shell PATH. Reinstall after moving the CLI or replacing the recorded Node installation. The public origin sets the base for comment links and is retained on subsequent installs.

`status` prints JSON with installed/loaded state, PID, plist and log paths. `logs` prints the last 200 lines of each log. stdout and stderr go to `service.stdout.log` and `service.stderr.log` in the state directory. After an install with a custom state directory, status/logs/uninstall recover that directory from the plist when no override is given. Uninstall unloads the job and removes its plist, retaining registry, key, preferences and logs. Service commands on other platforms return an explicit unsupported error; `adg serve` remains available there.

### Review handoff

`adg review` compares the resolved Git base against the current working tree and writes one artifact. In HTML, frames are grouped by direct and inherited change. Each inherited group starts with the median-area representative and its outliers, and expands to show every member. Before and After are rendered as native document content; the Difference pane shows the pixel diff. Click a preview to enlarge it or a frame title to open its source on a registered ADG board. With `--format=png`, the artifact is a static summary with up to 12 image cards and an omitted-frame count when applicable.

The default hybrid pass uses equal rendered structure to skip screenshots for supported frames, and runs the pixel comparison for the rest. Use `adg review --exact` when pixel-equivalent review coverage is required. `adg diff` exposes exact comparison artifacts and verdicts for automation.

`adg check` emits non-failing chapter warnings for component/module sources outside
`gallery.json` chapters (`CHAPTER_SOURCES_UNASSIGNED`) and chapters above 12 sources
(`CHAPTER_TOO_LARGE`). Organize chapters by feature, usually 3 to 12 sources each.
