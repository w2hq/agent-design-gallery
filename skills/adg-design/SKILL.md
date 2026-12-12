---
name: adg-design
description: Review a UI task in Agent Design Gallery (ADG), explore designs, apply a chosen direction, compare the real experience, or maintain TSX and scenes. Use only for explicit ADG requests or an active project workflow requiring ADG, including everyday edits in that workflow (ADG 设计、体验评审、画板评论、同步设计源).
---

# ADG design and implementation workflow

Use only when the user requests ADG or the active project instructions require it. Existing assets, imports and config files alone do not activate this workflow. Keep project-specific design approvals, source ownership and delivery checks.

## Work on the user's current decision

1. Identify what the user wants to do, what they already chose and what remains open. Record the starting Git revision with `base=$(git rev-parse HEAD)` before edits.
2. **Open direction.** Show the smallest working example that makes the decision clear. Choose the medium freely within the project rules. A real app preview or a trusted, self-contained interactive HTML prototype can express a design without a TSX mirror or kit. Compare alternatives on the same task and data when the choice warrants it. Ask for a decision before committing to an unresolved direction.
3. **Chosen direction.** Preserve the original Review HTML and SHA-256, along with the scope of the user's choice. Include any selected details from other options. Pin only the selected proposals in the next review. Never regenerate an approved reference from current components.
4. **Everyday edit.** Implement directly within the chosen direction. Update the affected sources according to the project rules. Avoid additional approval rounds for routine work.

## Check the whole affected experience

- Follow the actual flow through entry, transitions, related dialogs, alternate paths and recovery. Check other consumers of a changed shared control. Use `adg scene list --file=<project-path> --json` for known scenes and `adg owner` / `adg impact` for bound sources. Inspect the runtime and callers too. A file index can miss affected states.
- Match fixture values, viewport, theme, locale and actions across versions. Compare filled and focused states as well as idle ones. For example, type, paste and edit a grouped code in a real input. Check caret placement, visible grouping and the submitted value.
- Where timing matters, exercise hover, press, completion, interruption and reduced motion as applicable. Use `adg scene render <id> --record --json` for normal-speed evidence, or include a short local recording. Check keyboard operation. A still can hide lost feedback.
- Inspect the actual captures and replay the interaction yourself. Compare the result with the selected reference and check related states for consistent quality. Fix drift before handoff. Explain intentional differences and flag any states you could not verify. A passing capture or Compare check alone cannot judge the experience.

## Give the reviewer one link

For a task spanning design, related states or acceptance, keep the short-lived task JSON and evidence in the task's `runs/` directory. Collect only relevant items in one [task Review](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md#task-review). Include changed paths in `files` and check `data.scope.candidates`, `unmappedFiles` and each item’s `attention` before handoff. Include the prior UI when useful, the proposal or selected reference, and the implementation when available. Show important differences first. For a simple scene or frame change, the existing focused review can suffice.

```sh
adg review --task="$run/task.json" --json
adg review --scene=feature.ready --base="$base" --json
adg review --scenes --json
adg review --base="$base" --no-difference --json
adg review --base="$base" --head=HEAD --no-difference --json
adg review design/modules/example.tsx --base="$base" --no-difference --json
```

For a task, resolve media paths relative to the JSON file. Start with a proposal such as

```json
{ "title": "Sign in", "items": [{ "id": "sms", "title": "Code entry", "proposal": { "image": "filled.png", "prototype": "demo.html", "video": "edit.mp4" } }] }
```

After selection, use the original report's `data.path` and `data.sha256`. Use an existing scene or local media for the implementation. Keep unrelated choices out of the review.

```json
{
  "title": "Sign in",
  "reference": { "review": "<path>", "sha256": "<sha256>" },
  "items": [
    { "id": "sms", "title": "Code entry", "approved": "sms", "implemented": { "scene": "login.code", "record": true } },
    { "id": "switch", "title": "Account switcher", "implemented": { "image": "picker.png" } }
  ]
}
```

Choose one command appropriate to the scope. In mixed projects select explicit scenes or authored sources for their respective reviews. For concurrent edits, pin a committed comparison with `--head=HEAD` or scope working-tree reviews to affected inputs. Use `adg review <source>#<frame> --json` for a frame without a Git diff and `--max-frames=0` when every frame needs previewing.

Write notes, labels, capture exemptions and review descriptions in the reviewer's language. Use Simplified Chinese for Chinese-language reviews. Keep frame names in ASCII kebab-case. Return the clickable Hub link in `data.localUrl` so the reviewer can open it directly in IAB and annotate in place. If unavailable, follow `data.localUrlUnavailable` and resolve the cause where possible. Use `--format=embed` only for an explicit inline preview request on a supported review.

Apply IAB annotations to the identified version and state. Recheck the affected flow and share the revised Review. For ADG board comments, read `adg comments list --json` and `adg comments read <n> --json`. Reply or resolve the thread after verifying the fix.

## Maintain project-owned sources

Task evidence stays outside production sources. For a managed area, keep the project's existing track unless migrating it explicitly. Runtime code must never import `design/` or depend on ADG. When moving an area to scenes, retire the production TSX mirror and its bindings in the same migration.

### Scenes

Edit the runtime UI. Keep reusable scenario data, actions, readiness and `scene.sources` current. Exercise affected real interactions and run `adg scene check <id> --theme=system --json`. Keep one-off states in the task Review. Use the project's checks at closeout.

### Authored TSX

Use these steps when the project owns a TSX-backed area or requires an authored proposal. Follow [asset rules](https://github.com/w2hq/agent-design-gallery/blob/main/docs/asset-rules.md) and the [toolkit](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md). Run `adg types --json` before typechecking a fresh checkout.

1. Locate counterparts with `adg owner --file=<impl-path> --json`, `--text="<visible label>" --contains`, `--token=--<token-name>` or `--part=<source>#<Export>`. For shared changes, query `adg impact --source=<source> --part=<Export> --json`.
2. For proposed changes, edit the owning component, module or surface. Extend existing parts through props with unchanged defaults. Mark new or redesigned frames and matching `*.motion.json` edges with the same `proposed` scope. Use optional Frame `group` and `variant` for a component's variants. Follow [direction exploration](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#direction-exploration) for studies. Get any required approvals, including applicable `data.expressiveFrames`, before implementation.
3. Inspect the approved sources and tokens. Use `adg inspect <source> --frame=<name> --json` for layout, typography and paint, `adg inspect --transition=<id> --explain --json` for transitions and `adg motion --css` or `--json` for motion tokens. Reuse runtime components and sync semantic tokens. Keep shared kit views split by section.
4. Update owning `design/*.tsx` sources and `design/implementation.json` alongside the real code. Graduate implemented proposals by clearing `proposed` and adding exact bindings together. Use whole-source bindings for surfaces and version 2 for transition bindings. Supply required fixtures and captures or reasoned capture exemptions. Retire obsolete counterparts, rejected proposals and completed studies after preserving chosen evidence.
5. Iterate with `adg check --impacted --base="$base" --read-only --json` and targeted `adg render <source> --frame=<name> --theme=system --json`. Resolve errors before handoff. Check both themes on the [workflow triggers](https://github.com/w2hq/agent-design-gallery/blob/main/docs/design-toolkit.md#workflow) or explicit request. Use `adg compare` with configured fixtures to investigate text, layout and position differences. Follow repository checks at closeout.

For programmatic CLI output use `--json` and check `ok`, `error.code` and `error.next`. See the [agent interface](https://github.com/w2hq/agent-design-gallery/blob/main/docs/agent-interface.md).
