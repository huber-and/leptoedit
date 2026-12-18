import { invoke } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import type { RecentMenu } from '../ui/menu';

const MAX_DIRECTORY_LENGTH = 50;

/** Keeps the menu in step with the list, which the backend stores. */
export class RecentFiles {
  private home = '';

  constructor(
    private readonly menu: RecentMenu,
    private readonly isEnabled: () => boolean,
  ) {}

  async load(): Promise<void> {
    this.home = await homeDir();
    if (this.isEnabled()) await this.show(await invoke<string[]>('recent_files'));
    else await this.clear();
  }

  async remember(path: string): Promise<void> {
    if (this.isEnabled()) await this.show(await invoke<string[]>('remember_file', { path }));
  }

  async clear(): Promise<void> {
    await this.show(await invoke<string[]>('clear_recent'));
  }

  /** Whether the file still exists. If not, it leaves the list. */
  async allow(path: string): Promise<boolean> {
    const exists = await invoke<boolean>('allow_recent', { path });
    if (!exists) await this.show(await invoke<string[]>('recent_files'));
    return exists;
  }

  private show(paths: string[]): Promise<void> {
    return this.menu.show(paths.map((path) => ({ path, label: recentLabel(path, this.home) })));
  }
}

/** The name first, then the folder, because names like `values.yaml` say little on their own. */
export function recentLabel(path: string, home: string): string {
  const split = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  let directory = path.slice(0, split) || path.slice(0, split + 1);
  const base = home.replace(/[/\\]$/, '');
  if (base && (directory === base || /^[/\\]/.test(directory.slice(base.length))) && directory.startsWith(base)) {
    directory = `~${directory.slice(base.length)}`;
  }
  if (directory.length > MAX_DIRECTORY_LENGTH) directory = `…${directory.slice(-MAX_DIRECTORY_LENGTH)}`;
  return `${path.slice(split + 1)} — ${directory}`;
}
