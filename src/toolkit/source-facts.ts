import path from 'node:path';
import { realpathSync } from 'node:fs';
import type { ProjectConfig } from './config.ts';

interface FrameOwner {
  source: string;
  export: string;
}

interface ObservedFrame {
  name: string;
  html: string;
  owners?: FrameOwner[];
  document?: string;
}

interface ObservedSource<Frame extends ObservedFrame> {
  parts?: string[];
  frames: Frame[];
}
const entities: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', '#39': "'" };

export function* frameOwnerInstances(html: string) {
  for (const [, encoded] of html.matchAll(/\bdata-adg-owners="([^"]*)"/g)) {
    const value = encoded.replace(/&(quot|amp|lt|gt|#39);/g, (_, entity: string) => entities[entity]);
    const owners = JSON.parse(value) as FrameOwner[];
    yield* owners;
  }
}

export function frameOwners(html: string) {
  const result = new Map<string, FrameOwner>();
  for (const owner of frameOwnerInstances(html)) result.set(JSON.stringify(owner), owner);
  return [...result.values()];
}

export function mappingFacts(built: ObservedSource<ObservedFrame>) {
  return {
    parts: built.parts ?? [],
    frames: built.frames.map(frame => ({ name: frame.name, owners: frame.owners ?? frameOwners(frame.html) })),
  };
}

export function sourceFacts<Frame extends ObservedFrame>(
  config: Pick<ProjectConfig, 'root' | 'design'>,
  source: string,
  built: ObservedSource<Frame> & { imports: string[]; dependencies: string[] },
) {
  const root = realpathSync(config.root),
    design = realpathSync(config.design);
  const projectPath = (file: string) => path.relative(root, file).split(path.sep).join('/');
  const designPath = (name: string) => projectPath(path.join(design, name));
  return {
    source,
    parts: built.parts ?? [],
    imports: built.imports.map(designPath),
    dependencies: built.dependencies.map((file: string) =>
      path.isAbsolute(file) ? projectPath(file) : designPath(file),
    ),
    frames: built.frames.map(({ html, document: _document, ...frame }) => ({
      ...frame,
      parts: frameOwners(html).map(owner => ({ source: designPath(owner.source), part: owner.export })),
    })),
  };
}
