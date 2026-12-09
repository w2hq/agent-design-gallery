import { homedir } from 'node:os';
import path from 'node:path';

export const defaultStateDirectory = path.resolve(
  process.env.ADG_STATE_DIR || path.join(homedir(), '.agent-design-gallery'),
);
