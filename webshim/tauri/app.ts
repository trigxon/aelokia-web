/** AELOKIA Web — browser replacement for `@tauri-apps/api/app`. */
import { version } from '../../package.json';

export const APP_VERSION = version;

export async function getVersion(): Promise<string> {
  return version;
}

export async function getName(): Promise<string> {
  return 'aelokia';
}

export async function getTauriVersion(): Promise<string> {
  return '2.0.0-aelokia-web';
}
