---
name: adg-design
description: Use Agent Design Gallery for style exploration, design refinement, product implementation, blind visual review and rendered pixel inspection (风格探索、方案深化、产品实现、UI 改版、视觉盲评、像素检查、批注、验收). Project setup and asset governance are separate.
---

# ADG design and implementation workflow

Use ADG to explore, reuse and review UI. Respect repository scope and user instructions. Product code owns the shipped experience. A one-off review works without setup. In a maintained library, follow the affected assets through implementation. Keep broad library audits separate from everyday edits.

## Start from the decision

Choose the stage that answers the user's current question. Skip settled stages. Follow explicit requests to choose and implement independently, subject to project approvals.

- **Style exploration.** Would the user like this look? Feedback such as “too generic” or “try something more playful” reopens the visual direction, even during implementation. Aim to show the first visual within a minute or two. Shrink to one expressive section if a full screen would take longer. A still or a small standalone HTML sketch in scratch is enough. Show it inline or link directly as soon as it is legible, ahead of other options, interaction work, measurements and independent review. End the turn for feedback when the user is choosing a look.
- **Design refinement.** Can the user complete the key task? Develop the chosen look into a runnable prototype of the shortest useful flow. Look up relevant existing components, modules, tokens and fixture data. Reuse what fits and identify deliberate departures from current patterns. Include only the states needed to judge it. Match data across options when comparing the same action. Inspect the rendered result below. Share one review link and the action to try. When a choice is still open, end the turn for that decision. A preference for a style alone does not request implementation.
- **Product implementation.** When asked to build the agreed result, save the starting commit and work in the product. For routine changes, start from the [affected assets](#maintain-project-owned-sources). Preserve the selected details, including choices combined across options. Cover connected states and verify the actual flow against the choice. Share one focused review for substantial changes. Make small, clear fixes directly and verify the affected path.

For open exploration, pass on the user's intent and actual product constraints. Leave the concept, hierarchy, composition, copy, controls and medium open wherever the brief does. Study product behavior without imposing the current composition, component set or asset format. Keep the baseline available for comparison. Avoid common templates, invented content requirements, measurement hooks and hints about suspected defects.

- **Exploring different ideas.** When the user wants breadth, try distinct interpretations of what the person should notice or do first. Give parallel designers different starting points if helpful. Leave the means of expression to each. Compare the first impression and the structure with the colors and artwork mentally removed. If the options still tell the same story in the same order, count them as variations of one idea.
- **Comparing techniques.** Keep the brief stable and vary only the assistance under study. Preserve each first render before corrections. Track time to the first visible result separately from refinement and re-render time. Compare features that actually appeared. An absent feature is unobserved.

Choose the medium for the idea and the edits it may need. Live layout and SVG suit text, controls and precise illustration. Generated artwork can be combined with masks. For repeatable changes to lighting, materials or viewpoint, consider a procedural scene in Blender or custom code, rendered offline to transparent assets. Keep useful sources and generation inputs with the sketch. For retained artwork, group source and export by name in `design/art` when practical. Task Review accepts PNG and static WebP. Inspect `--pixels` alpha bounds and clearance for clipped transparent assets. When testing editability, change one property and inspect an area intended to stay fixed. Let the first legible sketch reach the user before doing this work.

For parametric hard-surface artwork, optionally use an installed [Sculta](https://github.com/wrong-nebula/sculta) CLI. Run `sculta spec` for the language, then `adg sculta "$run/case.sculta" --out-dir="$run/previews" --view=iso --json`. Check `diagnostics` for collisions. Use the PNG in a composition, retain the GLB for 3D work and use the SVG as a technical drawing. Choose a fresh output directory to preserve earlier variants.

For follow-ups, use the URL in the message or annotation. Without one, try `adg review --recent --json` in the project or `--recent --local` in the original scratch folder. Check the title, items, pinned version and conversation. Pin only what the user picked. Recency alone says nothing about a choice.

## Local geometry from the first sketch

Include this guidance in delegated design briefs. Choose the controls freely. For the ones you draw, define their internal geometry numerically in the native medium, including in Scenes and standalone HTML.

- Give functional icons and arrows a sized, centered box and an explicit path or CSS shape. Keep visible marks of adjacent actions optically comparable. Preserve native control semantics and set the arrow inset explicitly. Font symbols and spaces alone leave these details to font or browser defaults.
- Give neighboring labels a common alignment. Reserve the same space for active and idle states or paint indicators outside the text layout. Use an explicit gap between separate values and statuses.
- Check the visible edges of tightly spaced titles, small marks next to lettering and decoration near text. Account for stroke, transforms and font fallback. Keep intentional overlaps legible. For data graphics, check the plotted extremes and endpoints against the values and visible plot area.

Choose dimensions, type, illustration, composition and visual language for the idea. Add no controls or extra design sources to exercise the checks.

When spacing or overlap is hard to judge, [measure the rendered pair](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md#measure). For example, `adg measure --prototype="$run/a.html" --a=".title" --b=".art" --sweep=1,0,32 --json` tries moving B right without editing the sketch. Substitute `<source> --frame=<name>` or `--scene=<id>` for the prototype. Use existing selectors. Read `baseline`, `trials` and `limitations`. Preserve intentional layering, check the visible gap and re-render the actual edit. Use `--expect=<fingerprint>` to check whether earlier measurements still apply.

## Share a prototype

For one or more trusted, self-contained HTML prototypes, skip setup, task JSON and TSX conversion. Use a short, distinctive HTML title for each. For existing pages with the same title, supply one `--label` per prototype, in the same order. Remove external dependencies and use synthetic data. Run from a scratch folder with absolute paths if needed.

```sh
adg review --prototype="$run/a.html" --prototype="$run/b.html" --title="Chart controls" --local --json
```

For a shareable offline review, replace `--local` with `--out=review.html`. Include the original self-contained prototypes. The default file opens live and embeds small thumbnails. Reviewers can export the current state as PNG at their chosen scale. Use `--scale=1` for saved CSS-pixel evidence or `--scale=2` for high-density PNGs. Use `--mode=screenshot` for a screenshot-first review.

Use `--local` for a loopback-only link without registration. Omit it in a registered project to make the review discoverable there. Default preview size is 1440×900. Set `--viewport=1200x768` when relevant. Give the reviewer one clickable link. Use `data.items[i].prototypeUrls.proposal` to start directly in an interactive option or `data.localUrl` for the overview. For element-level IAB Annotation, share `data.items[i].standaloneUrls.proposal` when available or choose **独立打开** in the local prototype header. The standalone view starts from the initial state. Briefly name the action to try and the decision at stake. Never include credentials in a shared link.

For feedback on a review, read the actual shared report. A link with a position selects the corresponding item. Inspect the trusted prototype source and any saved PNGs. Recreate the reported state and fix the relevant path. Reuse the same item IDs and title for the revision. Share its new link and keep the old version intact.

```sh
adg review --read="$link" --out-dir="$run/evidence" --json
```

## Inspect the rendered result

Read the capture's `controlChecks` in the creation JSON (for prototypes and tasks, `data.items[].controlChecks[role]`). Share the first look promptly. Keep the original for experiments. Review flagged rectangles at actual size and check what the detector missed. Empty findings alone say nothing about coverage. Read `tested`, `unmeasured`, `limited` and `unavailable` for coverage. For Compare, inspect `attention` and both `controlChecks.design` and `controlChecks.implementation`. Check capture size and readiness first. Compare a clipped control’s `box` with `visibleBox`, even if the two sides agree. Check `pageErrors` and missing references for artwork that never appeared. Inspect lettering, layered graphics and chart values directly, including areas outside the measured rectangles.

During refinement and implementation, inspect the full view, correct confirmed defects in source and recapture. Preserve deliberate differences. The commands below require saved PNGs. For a compact review, capture the trusted prototype separately with the original viewport and `--scale=1`.

**Independent view.** For a substantial visual change or a requested experiment, use a fresh reviewer when available and authorized. Check that the images are safe to share. Give them only the original, unmarked PNGs from the new directory. Withhold the task link, filenames from the project, CLI output, source, design rationale, prompts, annotations and measurements. Ask “What do you understand at first glance? Where, if anywhere, does the image look wrong? Describe the visible effect.” Collect findings before revealing the context. Keep self-review distinct and proceed if independent review is unavailable.

```sh
adg review --read="$link" --blind --out-dir="$run/images" --json
```

**Rendered pixels.** Choose regions from what the design actually contains, including details the reviewer did not flag. Measure uncertain spacing, alignment and adjacent icon sizes on the original PNG. Repeat `--pixels=x,y,width,height` for related areas. Leave some flat background around the marks and exclude unrelated lines. To measure clearance to a border, include the nearby edge in a narrow strip through the marks.

```sh
adg review --read="$link" --pixels=200,30,80,24 --out-dir="$run/details" --json
```

Inspect `items[].pixels[role]`, warnings and crops. Compare `gapBefore`, size and centers of visible bands. For a faint edge, repeat the same region with a lower contrast threshold as a fifth value, e.g. `--pixels=200,30,80,24,32`. One band can contain several overlapping marks. Inspect the unsmoothed close-up for decoration crossing text or blurred artwork. DOM boxes describe layout and can miss both. Reconcile measurements and independent observations with the intended effect. Correct confirmed problems within scope and recheck the same state. Neither check grants approval.

## Look for what was lost

During product implementation, scale inspection to likely harm. Check the changed interaction for a small fix. For a redesigned flow, inspect a complete path and the places that could still feel like the previous product.

1. Trace from entry to outcome, including the next screen, alternate state, related dialogs, interruption and recovery. Check shared consumers. Use `adg scene list --file=<path> --json` for known scenarios or `adg owner` / `adg impact` for bound sources, then inspect actual callers.
2. Compare matching input, viewport, theme, locale, data and focus. For formatted inputs, type, paste, edit in the middle and check selection, caret, visual grouping and the value received by the application. Use synthetic data. Test keys and rapid retries where a late update could move a target or change what gets submitted.
3. For interactive polish, follow both the principal action and a **small secondary control** through rest, hover, press, release and settling. Compare *during* each interaction. A container animating can hide a static control inside it. Inspect a close-up on both sides. Also try reversal, focus return and reduced motion where applicable.
4. Verify behavior in the actual UI. Open each selected screenshot and check that its claimed state is actually visible. A fixture or filename alone can be misleading. Record a short interaction only when an unresolved question depends on timing or interruption and live inspection is insufficient. Fix drift within scope and rerun the affected path. Record a reproducible outstanding problem in `issue`, untested behavior in `gap`, and intentional differences in `note`. Never infer approval from Compare, a recording or pixel counts.

## Assemble one focused Review

Place transient inputs in the run directory. No framework or permanent fixture is needed for local media. For a task review, use the smallest useful evidence set. Prefer real product captures with safe data. Inspect the result before handoff.

```sh
adg review --task="$run/task.json" --json
adg review --read="$report" --item=mode --out-dir="$run/evidence" --json
```

Inspect returned `files`, plus `samples.path` if a recording is present. Compare equivalent moments. Check `attention`, any extraction warnings, `scope.candidates` and `unmappedFiles`. Keep the most consequential items first and omit unrelated states. See the [task format](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md#task-review).

Media paths are relative to the JSON file. For example, capture the chosen state of a trusted prototype.

```json
{
  "title": "Chart controls",
  "items": [{
    "id": "mode", "title": "Change period",
    "proposal": {
      "prototype": "chart.html",
      "capture": { "html": "chart.html", "viewport": "1200x768", "locale": "en-US",
        "actions": [{"hover": "#week"}, {"click": "#week"}] }
    }
  }]
}
```

After selection, use the original `data.path` and `data.sha256`. For the implementation, choose `capture` with a loopback `url` instead of `html`, a registered `scene`, or local `image` and `video`. Use `focus` for the same pixel rectangle on both sides or use separate boxes, such as `{"approved":[50,40,320,90],"implemented":[70,65,320,90]}`. Use `record: true` on a scene or capture only when useful.

```json
{
  "title": "Chart controls",
  "reference": { "review": "<path>", "sha256": "<sha256>" },
  "files": ["src/period.tsx"],
  "items": [
    { "id": "mode", "title": "Change period", "approved": "mode", "focus": [160,40,320,90],
      "implemented": { "scene": "chart.period" } },
    { "id": "range", "title": "Custom range", "implemented": { "image": "range.png" } }
  ]
}
```

For a single scene or TSX area, existing focused reports can suffice. Choose one appropriate command.

```sh
adg review --scene=feature.ready --base="$base" --json
adg review --scenes --json
adg review --base="$base" --no-difference --json
adg review --base="$base" --head=HEAD --no-difference --json
adg review design/modules/example.tsx --base="$base" --no-difference --json
```

In ADG 0.22+ mixed projects default to authored sources. Request runtime captures with `--scenes`. For concurrent edits, pin a committed comparison with `--head=HEAD` or select specific inputs. `adg review <source>#<frame> --json` selects a frame without a Git diff. Use `--max-frames=0` for all previews.

Use the reviewer's language for notes, labels and exemptions. Keep frame names in ASCII kebab-case. Return a clickable `data.localUrl` or the relevant item link. Keep IAB Annotation on the actual version and state. Iterate and share a revised link. Resolve `data.localUrlUnavailable` where possible. Use `--format=embed` only for explicit inline requests on supported reviews. For board comments, use `adg comments list --json` and `adg comments read <n> --json`. Reply or resolve after verification.

## Submit a selected Review to AAL

Use the acceptance gallery when the owner selects a change for testing. Work from the root of the repository bound to the AAL project. Keep the report under the project's configured output. For a prototype, add `--scale=1` or `--scale=2` during creation to keep the screenshot. Pin the selected version as `reference` and link the original item with `approved` when comparing an implementation.

1. Run `adg gallery list --json` and match the desired report by its full SHA-256. List omits image data by default. Add `--thumbnails` only for a visual picker. Recent results fold revisions. For an older selection use its original digest.
2. Inspect `adg gallery export "$sha256" --json` locally. Check the entire review for sensitive text, screenshots and recordings. Inspect each item's `gap`, `selectedFrom` and visible sides. An interactive-only side is omitted with a gap if another side is visible. For `GALLERY_MEDIA_MISSING`, capture the missing state from trusted inputs and verify the new selection. The export never runs HTML.
3. Check the project and version. Once authorized to share the whole review with that project's testers, submit once. Supply optional title, focus or tester ID as `assignee` via stdin. Only submit needs AAL on PATH.

```sh
printf '%s\n' '{"version":"4.4.1","focus":"Check task history after reconnecting."}' | adg gallery submit "$sha256" --project=client --stdin --confirm --json
```

Verify the returned card with `aal gallery show "$id" --project client --json`. Check `aal gallery list --project client --json` before retrying an uncertain write. Use `aal schema gallery --json` for subsequent actions. `--state-dir` on submit selects AAL state.

CLI submission works independently of the Hub. Read `adg gallery status --json` for the configured port, public origin and registered project slugs. Match the bound repository path locally. Keep paths and AAL invitations private.

Only on explicit authorization, run `adg gallery connect --port=4320 --confirm --json` with the local AAL port (1024–65535). This enables guest forwarding and the local owner's AAL link on registered Hub Reviews. `adg gallery disconnect --confirm --json` disables both (default). Refresh the Review after changing this setting. Remote owners get a CLI hint in settings. Status, connect and disconnect use ADG `--state-dir`.

## Maintain project-owned sources

When a product has a design library, locate the affected area during refinement or routine implementation. Start from a known source or use `adg owner --file=<implementation-path> --json`, then check consumers of shared parts with `adg impact`. Use `adg scene list --file=<path> --json` where a provider exists. Confirm the actual callers. A missing match can mean a gap in the map.

Reuse or extend the existing part, tokens and data. Keep affected states and their bindings current in the same change. A shared view may update the design automatically. Verify that result before adding any design code. Check the affected source and use targeted Compare when a corresponding fixture exists. Inspect the design and implementation separately for shared defects. Reserve whole-library work for a requested audit or a project requirement.

Before adding a frame, check whether the owning part already shows the case. In ADG 0.21+, extend its named `variants` for another same-host appearance. Keep independent choices in local slots and project only required Compare `samples`. Use a contextual `stateOf` render for a different host. Avoid generating combinations by default. See [choosing the owner](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md#choose-the-smallest-owner).

Drive Gallery from authored entries. In ADG 0.22+, reuse an existing runtime scenario with `compare.fixture: name => ({ scene: name, theme: "light" })` when fixture names match registered IDs. Keep one owner for each decision. Promote reusable states, artwork and source inputs with durable value. Leave experiments and task evidence in scratch. Preserve independent product checks and keep runtime code independent of ADG.

### Scenes

Edit the runtime UI. Keep reusable scenario data, actions, readiness and `scene.sources` current. Exercise affected real interactions and run `adg scene check <id> --theme=system --json`. Keep one-off states in the task Review. Promote a state into a reusable scene when it is hard to reach, repeatedly reviewed or carries substantial regression risk. Use real components, safe data and a meaningful ready condition. Use the project's checks at closeout.

### Authored TSX

Follow [asset rules](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md) and the [toolkit](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md) when maintaining an authored library. Run `adg types --json` before typechecking a fresh checkout.

1. Locate counterparts with `adg owner --file=<impl-path> --json`, `--text="<visible label>" --contains`, `--token=--<token-name>` or `--part=<source>#<Export>`. For shared changes, query `adg impact --source=<source> --part=<Export> --json`.
2. For proposed changes, edit the owning component, module or surface. Extend existing parts through props with unchanged defaults. Mark new or redesigned frames and matching `*.motion.json` edges with the same `proposed` scope. Use optional Frame `group` and `variant` for a component's variants. Follow [direction exploration](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#direction-exploration) for studies. Get any required approvals, including applicable `data.expressiveFrames`, before implementation.
3. Inspect the approved sources and tokens. Use `adg inspect <source> --frame=<name> --json` for layout, typography and paint, `adg inspect --transition=<id> --explain --json` for transitions and `adg motion --css` or `--json` for motion tokens. Reuse runtime components and sync semantic tokens. Keep shared kit views split by section.
4. Update owning `design/*.tsx` sources and `design/implementation.json` alongside the real code. Graduate implemented proposals by clearing `proposed` and adding exact bindings together. Use whole-source bindings for surfaces and version 2 for transition bindings. Supply required fixtures and captures or reasoned capture exemptions. Retire obsolete counterparts, rejected proposals and completed studies after preserving chosen evidence.
5. Iterate with `adg check --impacted --base="$base" --read-only --json` and targeted `adg render <source> --frame=<name> --theme=system --json`. Resolve errors before handoff. Check both themes on the [workflow triggers](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#workflow) or explicit request. Use `adg compare` with configured fixtures to investigate text, layout and position differences. Follow repository checks at closeout.

For programmatic CLI output use `--json` and check `ok`, `error.code` and `error.next`. See the [agent interface](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md).
