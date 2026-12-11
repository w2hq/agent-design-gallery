---
name: adg-design
description: Design targeted UI changes in Agent Design Gallery (ADG), iterate through boards/reviews/comments, apply approved ADG designs to real application code, and maintain the owning TSX bindings or runtime scenes during everyday UI edits. Use when asked to design a specific component, dialog, or page state in ADG, propose visual options, address ADG board comments, implement an approved ADG design in code, or sync UI code edits back to `design/` (针对某个点做设计 / 画设计稿 / 处理画板评论 / 设计应用到真实代码 / 同步设计源).
---

# ADG design and implementation workflow

Use this skill whenever a repository uses ADG (if not, run `adg-setup` first).

## Core mental model

- `design/*.tsx` files are **build-time static design specifications**, never runtime components. Application code must never import `design/` or depend on `@whzxc/agent-design-gallery`.
- For TSX-backed areas, design and real code stay aligned through four explicit links:
  1. Shared visual tokens (`design/tokens.css` ↔ runtime CSS / Tailwind theme; `adg motion --css` / `--json` for motion tokens).
  2. Exact counterpart bindings in `design/implementation.json`.
  3. Machine queries: `adg owner`, `adg inspect`, `adg impact`, `adg check`, `adg review`, `adg comments`, and optional `adg compare`.
  4. Lifecycle graduation: every `proposed` frame or transition loses its `proposed` marker and gains its binding in the same change that implements it.

Each shipped UI area has exactly one long-term design source of truth: TSX production sources with bindings in `design/implementation.json`, or a scene sourced from the running application. Choose per area and migrate one area at a time. When an area moves to scenes, retire its production TSX mirror and bindings in the same migration. TSX also owns proposals, new directions, studies and design-system specimens. Scene-backed areas use real UI captures for acceptance, Git base/head review and pinned comments. An approved TSX proposal and its implemented scene can be reviewed side by side during acceptance.

Reference contracts (read specific sections on demand rather than guessing schemas):
- Asset rules: `https://github.com/whzxc/agent-design-gallery/blob/main/docs/asset-rules.md`
- Toolkit contract: `https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md`
- Agent CLI contract (`--json` schemas, exit codes, comments): `https://github.com/whzxc/agent-design-gallery/blob/main/docs/agent-interface.md`

## Choose the route

Pick the route matching the user's request:

1. **Route 1 — Targeted design / redesign (Design-first):** the user asks to design a specific feature, component, dialog, or state within the current art direction.
2. **Route 2 — Apply approved design to real code (Design → Code):** the user approved proposed production frames and wants the real UI implemented.
3. **Route 3 — Everyday UI change (Code-first):** a routine layout, copy, or behavior edit that preserves the current visual direction and shared patterns.
4. **Route 4 — Board comments:** the user left comments in the ADG viewer and wants them addressed.
5. **Route 5 — Direction exploration (Design-first):** the user wants to choose or change the project's art direction.

Record the starting Git revision before editing so scoped checks and reviews stay exact:

```sh
base=$(git rev-parse HEAD)
```

## Review handoff and visual QA

Write `<Frame note="..." />`, capture exemption reasons, and other reader-facing review descriptions in the reviewer’s language. Use Simplified Chinese for Chinese-language reviews. Keep frame `name` identifiers in ASCII kebab-case and preserve identifiers and short technical terms verbatim.

Run `adg types --json` before typechecking authored designs in a fresh checkout. Use optional `<Frame group="Button" variant="Primary" />` metadata alongside the required frame name to group variants of the same component or element and label their pills. Give each element its own family when a feature spans layers. HTML reviews put high-value frames first, show small component families in dense grids, and show the first variant beneath a full-width pill bar when a larger low-density family starts collapsed in a mixed section. Low-density component, host, and specimen frames can group by source when they have no explicit group.

Generate one full HTML report for the scope. Choose the command that matches the review:

```sh
adg review --base="$base" --no-difference --json
adg review --base="$base" --head=HEAD --no-difference --json
adg review design/modules/example.tsx --base="$base" --no-difference --json
adg review --scenes --base="$base" --json
adg review --scene=feature.ready --base="$base" --json
```

For concurrent edits, use `--head=HEAD` to review committed work or pass explicit authored sources to scope a working-tree review. Use `adg review <source>#<frame> --json` for a frame selection without a Git diff. Pass `--max-frames=0` when approval needs every frame previewed.

Share `data.localUrl` when available. Otherwise report `data.localUrlUnavailable` with its next step and identify the saved artifact by `data.path`. Use `--format=embed` only when the reviewer explicitly requests an inline chat preview.

Use `adg inspect <source> --frame=<name> --json` and targeted `adg render <source> --frame=<name> --theme=system --json` for TSX visual QA. Use `adg scene check <id> --theme=system --json` for runtime scenes. Check both themes when theme-dependent visuals change or when requested. For a configured fixture, `adg compare --out-dir=<dir>` places comparison artifacts in a task directory.

## Route 1: Design a specific point (Design-first)

Do not redraw unrelated screens. Scope the change to the target feature or component.

1. **Locate existing design owners first:**

   ```sh
   adg owner --file=<impl-path> --json
   adg owner --text="<visible label>" --contains --json
   adg owner --token=--<token-name> --json
   ```

   If the change touches a shared component or token, preview downstream impact with:

   ```sh
   adg impact --source=design/components/<name>.tsx --part=<Export> --json
   ```

2. **Author the proposal in the right place:**
   - **Proposing a concrete component/module/surface change:** edit or add the owning file under `design/components/`, `design/modules/`, or `design/surfaces/` following [layers and placement](https://github.com/whzxc/agent-design-gallery/blob/main/docs/asset-rules.md#layers-and-placement), and mark every new or redesigned frame with `proposed="<scope>"` (a short kebab-case review scope name).
   - Extend existing parts through props with unchanged defaults instead of duplicating markup or inventing surface-local controls.
   - If proposing an interaction transition, add a `*.motion.json` edge with the same `proposed` scope ([frame transitions](https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md#frame-transitions)).
   - Apply [layout review](https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md#layout-review): group by meaning, keep one dismissal per overlay, paint via tokens only (never literal colors outside `data-brand`), and add frames only for visually distinct states (never duplicate frames for dark theme, locale, or width-only reflow).

3. **Check impacted sources:**

   ```sh
   adg check --impacted --base="$base" --read-only --json
   ```

   Resolve every error finding before showing the design.

4. Generate and share one full HTML report using the review handoff above.

5. **Hard stop:** do **not** implement a new visual direction or redesign in application code until the user approves the proposed frames.

## Route 2: Apply approved design to real code (Design → Code)

1. **Read exact design facts — do not eyeball:**
   - Read the approved TSX source(s) and any updated tokens in `design/tokens.css`.
   - Query computed layout, typography, colors, and token bindings when exact measurements matter:

     ```sh
     adg inspect design/modules/<feature>.tsx --frame=<name> --json
     ```

   - For every composed ADG component/module used in the frame, look up its existing runtime counterpart so you reuse it instead of rebuilding it:

     ```sh
     adg owner --part=design/components/<name>.tsx#<Export> --json
     ```

   - If motion edges or patterns changed, inspect them with `adg inspect --transition=<id> --explain --json` and export tokens/springs via `adg motion --css` or `adg motion --json`.

2. **Sync runtime tokens first:**
   - Propagate any new or changed declarations from `design/tokens.css` into the application's runtime stylesheet or Tailwind theme so both sides resolve identical semantic roles.
   - Keep feature styles free of literal paint values outside explicitly documented artwork exceptions.

3. **Implement in the real codebase:**
   - Build the UI using the project's framework, state/data layer, accessibility semantics, shared runtime components, and runtime tokens.
   - Keep layer ownership aligned on both sides: a control reused by ≥2 features belongs in the project's shared component layer; a single-feature visual stays inside its feature directory.
   - If implementation exposes a real gap (a required state or element missing from the design), extend the owning design source rather than silently inventing a mismatched control.

4. **Graduate the design assets in the same change:** For a scene-backed area, register or update the implemented scenario and review it alongside the approved proposal. Retire the completed proposal after acceptance. For a TSX-backed area:
   - Remove `proposed="..."` from the implemented `<Frame>` elements (and any graduated `*.motion.json` edges).
   - Delete rejected proposal frames and completed `design/studies/*` files immediately.
   - Update `design/implementation.json` ([implementation mappings](https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md#implementation-mappings)) with exact bindings for new or moved files/symbols/styles (whole-source bindings without `part` for surfaces; version 2 transition bindings for motion edges).
   - For current surface frames under `check.lifecycle: true`, declare `fixture` and `capture` when the project uses `compare`, or add a reasoned `captureExemptions` entry in `design/implementation.json` when faithful capture is unavailable.

5. Run the repository's checks and use the visual QA above for the affected frames or scenes. Treat Compare findings as a review list for text, layout, and position differences. Generate a review at handoff when requested.

## Route 3: Everyday UI change (Code-first)

For routine changes within the current visual direction, use the workflow for the affected area. For TSX-backed areas:

1. Implement the change in real code using existing shared components and runtime tokens.
2. Locate affected design sources:

   ```sh
   adg owner --file=<changed-impl-file> --json
   ```

3. Update the owning `design/*.tsx` sources and `design/implementation.json` in the same task. Delete retired counterparts and unreferenced assets immediately; never leave stale `OWNER_IMPLEMENTATION_MISSING` bindings.
4. Run `adg check --impacted --base="$base" --read-only --json` during iteration and the repository's required checks at closeout. Use the targeted visual QA above. Keep shared `kit` views split by section.

### Verify a scene-backed area

Implement the runtime change, update scenario data and readiness, then run `adg scene list --file=<project-path> --json` to find IDs explicitly indexed by that path. Exercise affected real interactions and run `adg scene check <id> --theme=system --json` during iteration. At closeout run the required repository checks and use the review handoff above when a Git comparison is needed. Share a TSX proposal and its implemented scene reports together when accepting a new direction.

## Route 4: Iterate on ADG board comments

1. Read open threads:

   ```sh
   adg comments list --json
   adg comments read <n> --json
   ```

2. For scene threads, update the runtime UI and verify the affected IDs with the scene workflow. For TSX threads, apply the requested design edits (and code edits if approved), then verify with `adg check --impacted --base="$base" --read-only --json` and `adg review --base="$base" --json`.
3. Reply or resolve each addressed thread once verified:

   ```sh
   adg comments reply <n> --author=<agent-name> --message="<summary>" --json
   adg comments resolve <n> --author=<agent-name> --message="<summary>" --json
   ```

## Route 5: Explore and select an art direction

Follow the toolkit's [direction exploration procedure](https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md#direction-exploration) and [study styling](https://github.com/whzxc/agent-design-gallery/blob/main/docs/design-toolkit.md#study-styling).

1. Write or refresh `design/direction.md`. Build and check the study set. Verify unbound `design/studies/` frames with `adg render --theme=both` and `adg review`, skipping `adg compare`. Send the brief, baseline, and evidence for independent critique.
2. Share the standalone ADG review and the viewer board for pinned comments. **Hard stop:** wait for the user's selection before translation. Record their choice and preserve the approved exemplar renders.
3. Translate the selection and follow the toolkit's per-surface loop for extensions. Use `data.expressiveFrames` to identify the proposed signature frames for user approval. Begin Route 2 only after that approval.

## Guardrails

- Always pass `--json` when reading CLI output programmatically and check `ok`, `error.code`, and `error.next`.
- Never treat a `proposed` frame as implemented or leave an implemented frame marked `proposed`.
- Keep each change cohesive: do not mix speculative redesigns into structural refactors or unrelated bug fixes.
- Report verified commands, review artifact paths, bindings updated, and any unverified scope.
