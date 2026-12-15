import type { ComparisonTarget } from './compare.ts';
import { loadConfig } from './config.ts';
import type { SpatialOptions } from './spatial.ts';
import type { Theme } from './theme.ts';
import type { NormalizedSceneProvider } from './scene-provider.ts';
import { managedSceneCapture, sceneError } from './scene-revision.ts';

type Request = { id: number } & (
  | { operation: 'init'; root: string; timeout: number }
  | { operation: 'capture'; scene: string; theme: Theme; recording?: string; inspect?: boolean }
  | { operation: 'compare'; scene: string; theme: Theme; options: ComparisonTarget }
  | { operation: 'measure'; scene: string; theme: Theme; options: SpatialOptions }
  | { operation: 'close' }
);
let provider: NormalizedSceneProvider | undefined;
let capture: Awaited<ReturnType<typeof managedSceneCapture>> | undefined;
process.on('message', async (request: Request) => {
  const { id } = request;
  try {
    let value;
    if (request.operation === 'init') {
      const config = await loadConfig(request.root, {
        discover: false,
        checkVersion: false,
        fresh: true,
        sceneRuntime: true,
      });
      provider = config.sceneProvider;
      if (!provider) throw new Error('The project snapshot has no sceneProvider');
      capture = await managedSceneCapture(provider, request.timeout);
      value = provider.scenes;
    } else if (request.operation === 'compare' || request.operation === 'capture' || request.operation === 'measure') {
      if (!capture || !provider) throw new Error('The scene worker has not been initialized.');
      const scene = provider.scenes.find(scene => scene.id === request.scene);
      if (!scene) throw new Error('Scene missing from the project snapshot: ' + request.scene);
      if (request.operation === 'compare') {
        const { png, ...reading } = await capture.compare(scene, request.theme, request.options);
        value = { ...reading, png: png?.toString('base64') };
      } else if (request.operation === 'measure') value = await capture.measure(scene, request.theme, request.options);
      else {
        const frame = await capture.render(scene, request.theme, request.recording, request.inspect);
        const png = frame.png.toString('base64');
        value =
          request.recording || request.inspect
            ? { png, capture: frame.capture, controlChecks: frame.controlChecks }
            : png;
      }
    } else if (request.operation === 'close') await capture?.close();
    else throw new Error('Unknown scene worker operation.');
    process.send?.({ id, value });
  } catch (error) {
    process.send?.({ id, error: sceneError(error) });
  }
});
