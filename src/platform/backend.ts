import { Channel, invoke } from '@tauri-apps/api/core';
import type { KubeBackup, KubeContexts, KubeDeployment, KubePod } from '../kube/kube';
import type { KubeKind, KubeObject } from '../kube/kube-text';

export { Channel };

/** Every command that reaches the cluster names the tools from the settings. Empty stands for the default. */
export interface KubeTools {
  readonly kubectl: string;
  readonly kubeconfig: string;
}

export interface KubePlace {
  readonly context: string;
  readonly namespace: string;
  readonly kind: KubeKind;
  readonly name: string;
}

export interface KubeLogRequest {
  readonly context: string;
  readonly namespace: string;
  readonly target: { readonly pod: { readonly name: string; readonly container: string; readonly previous: boolean } } | { readonly selector: string };
  readonly tail: number;
  readonly since: string | null;
}

export type KubeLogEvent = { readonly text: string } | { readonly end: string | null };

export interface KubeChange extends KubePlace {
  readonly key: string;
  /** Null when the entry should not exist yet. */
  readonly expected: string | null;
  readonly value: string;
}

export interface SortFormatFiles {
  readonly folder: string;
  readonly files: ReadonlyArray<{ readonly name: string; readonly path: string; readonly text: string }>;
  /** Files that could not be read, with the reason. */
  readonly problems: readonly string[];
}

/**
 * The commands of the Rust backend in `src-tauri/src`, with their arguments and result. Only this module calls them,
 * and the stand-in in `dev/mock-tauri.ts` serves the same table, so the compiler finds a command that one side lacks.
 * `save_file` sends raw bytes and goes through `saveBytes`.
 */
export interface Backend {
  set_unsaved: [{ unsaved: boolean }, void];
  take_open_requests: [void, string[]];
  release_waiters: [{ path: string }, void];
  font_families: [void, string[]];
  restart: [void, void];
  recent_files: [void, string[]];
  remember_file: [{ path: string }, string[]];
  clear_recent: [void, string[]];
  allow_recent: [{ path: string }, boolean];
  sort_formats: [void, SortFormatFiles];
  open_sort_formats: [void, void];
  kube_contexts: [KubeTools, KubeContexts];
  kube_namespaces: [KubeTools & { context: string }, string[]];
  kube_names: [KubeTools & Omit<KubePlace, 'name'>, string[]];
  /** The object as JSON. */
  kube_object: [KubeTools & KubePlace, string];
  /** Null when written; otherwise the object as it is now, because the entry changed in between. */
  kube_write: [KubeTools & { change: KubeChange }, KubeObject | null];
  kube_pods: [KubeTools & { context: string; namespace: string; selector: string | null }, KubePod[]];
  kube_deployments: [KubeTools & { context: string; namespace: string }, KubeDeployment[]];
  kube_log: [KubeTools & { request: KubeLogRequest }, string];
  kube_follow: [KubeTools & { request: KubeLogRequest; id: number; channel: Channel<KubeLogEvent> }, void];
  kube_unfollow: [{ id: number }, void];
  kube_backups: [void, KubeBackup[]];
  kube_backup: [{ id: string }, KubeObject];
  delete_kube_backups: [void, void];
}

export type BackendCommand = keyof Backend;
export type BackendArgs<K extends BackendCommand> = Backend[K][0];
export type BackendResult<K extends BackendCommand> = Backend[K][1];

export function call<K extends BackendCommand>(
  command: K,
  ...args: BackendArgs<K> extends void ? [] : [BackendArgs<K>]
): Promise<BackendResult<K>> {
  return invoke<BackendResult<K>>(command, args[0] as Record<string, unknown> | undefined);
}

/** Writes a file. The bytes travel outside the JSON payload; the backend exchanges the file once they are complete. */
export async function saveBytes(path: string, bytes: Uint8Array): Promise<void> {
  await invoke('save_file', bytes, { headers: { path: encodeURIComponent(path) } });
}

/** All command names, checked against `generate_handler!` in `src-tauri/src/main.rs` by a test. */
export const BACKEND_COMMANDS = Object.keys({
  set_unsaved: 1, take_open_requests: 1, release_waiters: 1, font_families: 1, restart: 1, recent_files: 1,
  remember_file: 1, clear_recent: 1, allow_recent: 1, sort_formats: 1, open_sort_formats: 1, kube_contexts: 1,
  kube_namespaces: 1, kube_names: 1, kube_object: 1, kube_write: 1, kube_pods: 1, kube_deployments: 1, kube_log: 1,
  kube_follow: 1, kube_unfollow: 1, kube_backups: 1, kube_backup: 1, delete_kube_backups: 1,
} satisfies Record<BackendCommand, 1>) as BackendCommand[];
