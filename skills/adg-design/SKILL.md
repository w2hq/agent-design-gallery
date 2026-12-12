---
name: adg-design
description: Use Agent Design Gallery for style exploration, design refinement, product implementation and UI review (风格探索、方案深化、产品实现、UI 改版、评审、批注、验收). Project setup and asset governance are separate.
---

# ADG design and implementation workflow

Use ADG to help people choose a direction, inspect the actual result and continue from feedback. Respect repository scope and user instructions. Product code owns the shipped experience. A review works without adopting a design library. Existing configs, fixtures and design files do not require setup, TSX synchronization, full Compare or extra approvals.

## Start from the decision

Choose the stage that answers the user's current question. Skip settled stages. Follow explicit requests to choose and implement independently, subject to project approvals.

- **Style exploration.** Would the user like this look? Feedback such as “too generic” or “try something more playful” reopens the visual direction, even during implementation. Aim to show one representative view in the first minute or two. Use sample content and a static sketch or a small standalone HTML page in scratch. Show the visual itself inline when possible, or link directly to it. Leave other screens, interactions, themes, responsive polish and product code for later. End the turn here for feedback.
- **Design refinement.** Can the user complete the key task? Develop the chosen look into a runnable prototype of the shortest useful flow. Include only the states needed to judge it. Keep the task and sample data comparable across alternatives. Share one review link and the action to try. When a choice is still open, end the turn for that decision. A preference for a style alone does not request implementation.
- **Product implementation.** When asked to build the agreed result, save the starting commit and work in the product. Preserve the selected details, including choices combined across options. Cover connected states and verify the actual flow against the choice. Share one focused review for substantial changes. Make small, clear fixes directly and verify the affected path.

For follow-ups, use the URL in the message or annotation. Without one, try `adg review --recent --json` in the project or `--recent --local` in the original scratch folder. Check the title, items, pinned version and conversation. Pin only what the user picked. Recency alone says nothing about a choice.

## Share a prototype

For one or more trusted, self-contained HTML prototypes, skip setup, task JSON and TSX conversion. Use a short, distinctive HTML title for each. For existing pages with the same title, supply one `--label` per prototype, in the same order. Remove external dependencies and use synthetic data. Run from a scratch folder with absolute paths if needed.

```sh
adg review --prototype="$run/a.html" --prototype="$run/b.html" --title="Chart controls" --local --json
```

Use `--local` for a loopback-only link without registration. Omit it in a registered project to make the review discoverable there. Default preview size is 1440×900. Set `--viewport=1200x768` when relevant. Give the reviewer one clickable link. Use `data.items[i].prototypeUrls.proposal` to start directly in an interactive option or `data.localUrl` for the overview. For element-level IAB Annotation, share `data.items[i].standaloneUrls.proposal` when available or choose **独立打开** in the local prototype header. The standalone view starts from the initial state. Briefly name the action to try and the decision at stake. Never include credentials in a shared link.

For feedback on a review, read the actual shared report. A link with a position selects the corresponding item. Inspect the returned PNGs and trusted prototype source. Recreate the reported state and fix the relevant path. Reuse the same item IDs and title for the revision. Share its new link and keep the old version intact.

```sh
adg review --read="$link" --out-dir="$run/evidence" --json
```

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

In mixed projects select explicit scenes or authored sources. For concurrent edits, pin a committed comparison with `--head=HEAD` or select specific inputs. `adg review <source>#<frame> --json` selects a frame without a Git diff. Use `--max-frames=0` for all previews.

Use the reviewer's language for notes, labels and exemptions. Keep frame names in ASCII kebab-case. Return a clickable `data.localUrl` or the relevant item link. Keep IAB Annotation on the actual version and state. Iterate and share a revised link. Resolve `data.localUrlUnavailable` where possible. Use `--format=embed` only for explicit inline requests on supported reviews. For board comments, use `adg comments list --json` and `adg comments read <n> --json`. Reply or resolve after verification.

## Maintain project-owned sources

Task evidence stays outside production sources. Use the maintenance steps below only for an explicitly managed scene or authored library task. Preserve existing assets and independent product checks. Keep production code independent of the toolkit.

### Scenes

Edit the runtime UI. Keep reusable scenario data, actions, readiness and `scene.sources` current. Exercise affected real interactions and run `adg scene check <id> --theme=system --json`. Keep one-off states in the task Review. Promote a state into a reusable scene when it is hard to reach, repeatedly reviewed or carries substantial regression risk. Use real components, safe data and a meaningful ready condition. Use the project's checks at closeout.

### Authored TSX

Use these steps only when explicitly maintaining bound TSX sources or when an authored proposal is required. Follow [asset rules](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md) and the [toolkit](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md). Run `adg types --json` before typechecking a fresh checkout.

1. Locate counterparts with `adg owner --file=<impl-path> --json`, `--text="<visible label>" --contains`, `--token=--<token-name>` or `--part=<source>#<Export>`. For shared changes, query `adg impact --source=<source> --part=<Export> --json`.
2. For proposed changes, edit the owning component, module or surface. Extend existing parts through props with unchanged defaults. Mark new or redesigned frames and matching `*.motion.json` edges with the same `proposed` scope. Use optional Frame `group` and `variant` for a component's variants. Follow [direction exploration](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#direction-exploration) for studies. Get any required approvals, including applicable `data.expressiveFrames`, before implementation.
3. Inspect the approved sources and tokens. Use `adg inspect <source> --frame=<name> --json` for layout, typography and paint, `adg inspect --transition=<id> --explain --json` for transitions and `adg motion --css` or `--json` for motion tokens. Reuse runtime components and sync semantic tokens. Keep shared kit views split by section.
4. Update owning `design/*.tsx` sources and `design/implementation.json` alongside the real code. Graduate implemented proposals by clearing `proposed` and adding exact bindings together. Use whole-source bindings for surfaces and version 2 for transition bindings. Supply required fixtures and captures or reasoned capture exemptions. Retire obsolete counterparts, rejected proposals and completed studies after preserving chosen evidence.
5. Iterate with `adg check --impacted --base="$base" --read-only --json` and targeted `adg render <source> --frame=<name> --theme=system --json`. Resolve errors before handoff. Check both themes on the [workflow triggers](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#workflow) or explicit request. Use `adg compare` with configured fixtures to investigate text, layout and position differences. Follow repository checks at closeout.

For programmatic CLI output use `--json` and check `ok`, `error.code` and `error.next`. See the [agent interface](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md).
