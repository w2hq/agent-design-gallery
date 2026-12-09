import { moduleURL } from '../../module-url.ts';
import { reactAdapter } from './react.ts';

export function getKitAdapter(config?: { kit?: { engine: string } | null } | null) {
  return config?.kit?.engine === reactAdapter.engine ? reactAdapter : null;
}

export function kitFingerprintFiles() {
  return [
    './config',
    './html-markers',
    './index',
    './react',
    './react-runtime',
    './vendor',
    '../observation-dynamic',
  ].map(file => moduleURL(file, import.meta.url));
}
