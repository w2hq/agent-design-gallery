---
name: adg-setup
description: Install Agent Design Gallery (ADG) or explicitly adopt and maintain a reusable design library or scene provider (安装、接入或治理 ADG). Use adg-design for ordinary UI work and review.
---

# ADG setup

Use this setup path for an installation or explicit adoption task. Routine design and review use the installed `adg-design` skill. Existing assets, imports and config files alone do not request setup.

For a one-off review, use `adg review --prototype=demo.html --local --json` or `adg review --task=task.json --local --json` with a running Hub. Skip project adoption. Follow the [review skill](https://github.com/w2hq/agent-design-gallery/blob/main/skills/adg-design/SKILL.md) for choices, human feedback and acceptance.

Set up [Agent Design Gallery (ADG)](https://github.com/w2hq/agent-design-gallery) for a repository so agents and humans share checkable TSX design sources and real application scenes.

Preserve useful existing assets. Choose the lightest source for each purpose. A component, module or surface can be composed in TSX while a Scene exercises a connected state of the same feature. Keep shared styling and data in one place. Retire a source only after verifying that its distinct uses and links have moved.

## Sources of truth

Link these public specifications from project documentation; do not copy their generic rules into consumer repos:

- Asset rules (layers, tokens, imports, frames, lifecycle, adoption, motion): `https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md`
- Toolkit contract (TSX syntax, Tailwind v4 tokens, `check`, `implementation.json`, `compare`, `review`, `motion`): `https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md`
- Agent CLI contract (`--json` schemas, exit codes, error codes, `next` recovery actions): `https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md`

Check exact CLI flags with `adg --help --json` or `adg <command> --help --json`.

## 1. Ensure ADG CLI and skills are installed

1. Check `adg --version`. If missing or older than the project's `requires` range in `adg.config.*`, install globally:

   ```sh
   npm install -g @whzxc/agent-design-gallery
   ```

   Never add `@whzxc/agent-design-gallery` to a project's `package.json` or vendor the toolkit.

2. Install the bundled ADG skills (`adg-setup`, `adg-design`) for the active agent so later sessions have them:

   ```sh
   adg skill install --target=codex --json        # or claude-code, antigravity, cursor, agents
   # Or target a custom / project-local skills directory:
   adg skill install --dir=.agents/skills --json
   ```

   Update symlinked or externally managed skill directories through their manager. The installer refuses to replace a skill symlink.

3. Browser-backed commands (`check`, `render`, `compare`, `diff`) use Playwright's Chromium. If a command returns `CHROMIUM_UNAVAILABLE`, run the exact `error.next[0].argv` it reports (for example `npx playwright@<version> install chromium`).

## 2. Inspect the repository before editing

Inspect the repository root and detect which track applies:

- Legacy `sdg.config.{mjs,js,ts}` present: run `adg migrate --json` first before other commands.
- **Track A — Greenfield (no UI code, no `design/`):** explore any open direction before adopting tokens and surfaces.
- **Track B — Existing UI codebase without `design/`:** onboard incrementally through one pilot page/feature.
- **Track C — Existing `design/` library:** run a read-only audit and govern in check-decided batches (or adopt motion).

For an existing design library in a fresh checkout or worktree, run `adg types --json` before `tsc` to regenerate `design/.adg/` declarations.

Always identify the frontend stack (React, Vue, plain HTML/CSS, Tailwind, CSS custom properties, design tokens, local dev server, and test/fixture setup) before proposing changes.

## Track A: Greenfield project

1. Run `adg init --json`.
2. For an open direction, use the quick exploration in `adg-design`. Use authored studies only when the project requests them.
3. For authored studies, run `adg check --read-only --json` and share the scoped review link. For other media, share the sketch or interactive preview directly.
4. **Obtain the user’s direction choice unless already provided** before authoring `design/tokens.css`, `design/components/`, a pilot `design/surfaces/` entry, and removing the starter `example.tsx` files and chosen study.

## Track B: Existing UI codebase without `design/`

Start Gallery with a small set of authored TSX entries and local variants. Add optional runtime verification after Step 5 for hard-to-reach or high-risk product states. In ADG 0.22+ a Compare fixture can return `{ scene, theme }` to reuse a registered capture. Keep a scene-only pilot when the scope is runtime verification alone.

Do **not** draw the whole application at once. Onboard one cohesive pilot first.

### Step 1: Propose pilot scope (stop if ambiguous)

Inspect the app's pages, shared components, and stylesheets, then report:
- Detected stack and existing token/style files
- Proposed pilot scope (1 representative screen or feature, plus its shared controls)
- Adoption stage target (Stage 1: boards + review; Stage 2: `implementation.json` + `strictLayers`/`lifecycle`; Stage 3: `compare` adapter + implementation style checks + motion)
- Whether token normalization may adjust minor visual differences up front or must ask per change

Pause for user confirmation if the pilot scope or appearance policy was not already stated.

### Step 2: Bootstrap configuration and tokens

1. Run `adg init --json`.
2. Update `adg.config.mjs`:
   - Set `requires` to `>=<installed-version>`.
   - During initial pilot authoring, keep `check: { strictLayers: true, lifecycle: false }` until `design/implementation.json` covers the pilot, then enable `lifecycle: true`.
3. Extract the app's existing visual tokens into `design/tokens.css`:
   - Exactly two blocks: `:root { ... }` (light) and `:root[data-theme="dark"] { ... }` (only overrides that change in dark).
   - Keep the four required tokens: `--font-ui`, `--font-mono`, `--canvas`, `--text`.
   - Name all tokens by semantic role (`--surface`, `--text-secondary`, `--radius-panel`), never by raw value (`--gray-200`, `--radius-6`). Follow [tokens](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#tokens).
4. Delete starter `example.tsx` / `fixtures/example.ts` files as soon as real pilot sources exist.

### Step 3: Split existing UI into ADG layers

Core mental model: **`design/*.tsx` are build-time static visual specs, never imported by application runtime code.** Two authoring modes exist ([sources](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#sources)):
- **Default zero-dependency string-JSX** (best for irregular UI, games, or custom chrome): no React state/hooks/effects, no `<style>` tags, no npm package imports, and HTML `class` (not `className`).
- **Optional Component-library `kit` mode (`engine: 'react'`)** (best for regular standard-UI apps): configures `kit` in `adg.config.mjs` so `design/` shares `kit.ui` primitives and stateless presentational views directly with app code instead of duplicating markup, while preserving `design/tokens.css`, `@theme inline` color mappings in `kit.css` (guarded by `KIT_THEME_UNMAPPED`), and `< ~300`-line section-split shared views. Pass variants via plain props (including explicit `timeZone` when formatting clocks), put sample data in `design/fixtures/`, and put brand SVGs/images in `design/art/`.

Map existing UI code to ADG layers using the first rule that applies ([layers and placement](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#layers-and-placement)):

1. **Values** (colors, type sizes, radii, shadows, spacing roles, motion timing) → `design/tokens.css`.
2. **Shared building blocks** embedded by **two or more** feature blocks (buttons, fields, badges, status pills, shared cards, entity marks — domain meaning is allowed) → `design/components/<name>.tsx`.
   - Do **not** mirror a catch-all `src/components/` folder blindly: if a component is used by only one feature, keep it inside that feature's module until a second feature embeds it (`check.singleConsumer` warns otherwise).
3. **Feature blocks** with their own states and composition → `design/modules/<feature>.tsx`.
   - Split by feature, not by page.
   - When a feature module grows large (roughly >400 lines), convert it into a feature folder: `design/modules/<feature>/index.tsx` (the public entry and only frame source) plus sibling internal TSX part files. Surfaces import only `index.tsx`.
4. **Full-page / full-region layouts** placing modules and components side by side → `design/surfaces/<name>.tsx`.
   - Surfaces contain only layout glue (`flex`, `grid`, `gap`, `padding`) and introduce no new controls or inline visual patterns.

Frame authoring rules ([states, frame names, and fidelity](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#states-frame-names-and-fidelity)):
- Start with one entry per task. Keep local appearances on the smallest owner. With ADG 0.21+, use `Frame variants` for same-host cases, independent slots for composable choices, `samples` for Compare and `stateOf` for another rendering context. See [ownership examples](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#choose-the-smallest-owner).
- Add a frame only for a visually distinct appearance. Never add separate frames for dark theme (rendered automatically from tokens), width-only reflow, or extra locales.
- Single-part files name frames by state (`primary`, `disabled`); multi-part files prefix with the part (`<part>-<state>`).
- Group component and module sources into `design/gallery.json` chapters (3–12 sources per chapter, within one layer).

### Step 4: Bind implementation counterparts and verify

1. Create `design/implementation.json` (`version: 1`, or `version: 2` when binding motion transitions; schema in [implementation mappings](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#implementation-mappings)):
   - Map each pilot implementation file/symbol/CSS to its defining `design/` source and `part`.
   - Bind surfaces as whole sources (omit `part`).
   - Use exported JS/TS symbol names for automatic lexical lookup, or an exact unique `anchor` substring for non-exported / non-JS/TS symbols (such as Vue or CSS).
2. Run verification:

   ```sh
   adg check --read-only --json
   adg owner --file=<pilot-impl-file> --json
   adg owner --part=design/components/<name>.tsx#<Export> --json
   ```

3. For Stage 2+, once pilot bindings pass (and surface frames either have `fixture`/`capture` or reasoned `captureExemptions` in `design/implementation.json`), set `check.lifecycle: true` and re-run `adg check --read-only --json`.
4. For Stage 3 (optional, when the app has deterministic local fixtures):
   - Add a `compare` adapter to `adg.config.mjs` ([compare](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#compare)).
   - Add consumer-side literal-paint, shared-consumer, and token-naming checks ([implementation checks](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#4-add-implementation-checks)).

### Step 5: Wire project agent instructions

For a requested project adoption, record only project-specific ownership or approvals in the repository’s agent instructions. Direct ordinary UI work to `adg-design`. Keep library maintenance and related checks scoped to the assets the project explicitly manages.

### Optional runtime verification and scene migration

1. Select one shipped UI area and register stable scenario IDs in `sceneProvider` using the [provider protocol](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#scenes). Use real routes, deterministic state and semantic readiness. Classify scenes as needed; the default category is Scenes. Set `sources: []` only when the project has no authored TSX.
2. Use `adg scene list --json` and `adg scene check <id> --json` for the pilot. Run whole-project `adg check --read-only --json` and share `adg review --scenes --json`. Use the dedicated TSX frame review for proposals and specimens.
3. Adding a Scene preserves independent TSX sources and their bindings. For an explicit replacement, verify consumers, coverage and comment destinations first. Retire only superseded frames and bindings. Declare exact `legacyFrames` and unique `legacyChapters` where appropriate. Preview `adg comments migrate --json` before applying changes.

## Track C: Existing `design/` library (governance and motion)

1. **Governance:** follow [adopting an existing project](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#adopting-an-existing-project) in order:
   - Use `adg check --inventory --json` when supported for actual source consumers, implementation bindings and supporting files. Confirm usage in the product, fixtures, imports, comments and history before consolidating candidates.
   - Read `summary.organization` and `candidates.variantSets` in the inventory. Compare primary entries, variants, total renders and fixture coverage separately. Inspect same-owner candidates before merging. Preserve named links and motion endpoints. Verify the old and new renders for changed families.
   - On older versions use `adg check --read-only --json`. Separate confirmed problems from unverified candidates before editing.
   - Follow the documented batch order. Obtain approval for unapproved appearance changes and continue independent structural work.
   - Execute check-decided governance steps in batches (Enforce → Placement → Tokens → Lifecycle → Close).
2. **Motion adoption:** follow [adopting motion](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#adopting-motion) using `adg motion --coverage --json`:
   - Round 1: inventory and map runtime motion sites in `design/motion-patterns.json` (design-only).
   - Round 2: author and bind one pilot playable flow (`*.motion.json`), verify clean `adg check`, and enable `check.strictMotion: true`.
   - Round 3: list runtime alignment gaps and **stop for project owner approval** before changing runtime behavior.

## Guardrails

- Always pass `--json` when reading CLI output programmatically; branch on `ok`, `error.code`, and `error.next`.
- Do not patch or vendor ADG. Report a minimal reproduction, mark dependent checks blocked, and complete unaffected work.
- Report what changed, the checks run and their results, remaining exceptions/gaps, and any decisions needed from the user.
