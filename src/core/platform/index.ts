import type { Platform } from './types';
import { win32Platform } from './win32';
import { posixPlatform } from './posix';

export type { Platform, ShellKind } from './types';

export const platform: Platform = process.platform === 'win32' ? win32Platform : posixPlatform;
