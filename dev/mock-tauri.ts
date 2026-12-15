// Stands in for the Tauri backend when the page runs in a plain browser (`npm run dev`).
// Loaded in development only; `window.__mock` lets a test script steer dialogs and files.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

const mock = {
  files: new Map<string, Uint8Array>(),
  /** Set an entry to pretend another program wrote the file. */
  modified: new Map<string, number>(),
  openRequests: [] as string[],
  clipboard: '',
  /** Answers for the next dialogs, in order. */
  answers: [] as unknown[],
  log: [] as string[],
};
(window as unknown as { __mock: typeof mock }).__mock = mock;

const handles: Array<{ path: string; offset: number }> = [];

mockWindows('main');
mockIPC(
  (cmd, payload) => {
    const args = (payload ?? {}) as Record<string, any>;
    mock.log.push(cmd);
    switch (cmd) {
      case 'plugin:dialog|open':
      case 'plugin:dialog|save':
      case 'plugin:dialog|message':
        mock.log.push(JSON.stringify(args));
        return mock.answers.shift() ?? null;
      case 'plugin:clipboard-manager|read_text':
        return mock.clipboard;
      case 'plugin:path|resolve_directory':
        return '/config';
      case 'plugin:path|join':
        return args.paths.join('/');
      case 'plugin:path|basename':
        return args.path.split('/').pop();
      case 'plugin:fs|exists':
        return mock.files.has(args.path);
      case 'plugin:fs|read_file':
        if (!mock.files.has(args.path)) throw new Error(`not found: ${args.path}`);
        return mock.files.get(args.path);
      case 'plugin:fs|stat': {
        const bytes = mock.files.get(args.path);
        if (!bytes) throw new Error(`not found: ${args.path}`);
        return { isFile: true, isDirectory: false, isSymlink: false, size: bytes.length, mtime: mock.modified.get(args.path) ?? 1 };
      }
      case 'plugin:fs|open':
        handles.push({ path: args.path, offset: 0 });
        return handles.length - 1;
      case 'plugin:fs|seek':
        return (handles[args.rid]!.offset = args.offset);
      case 'plugin:fs|read': {
        const handle = handles[args.rid]!;
        const chunk = mock.files.get(handle.path)!.slice(handle.offset, handle.offset + args.len);
        handle.offset += chunk.length;
        const result = new Uint8Array(args.len + 8);
        result.set(chunk);
        new DataView(result.buffer).setBigUint64(args.len, BigInt(chunk.length));
        return result.buffer;
      }
      case 'font_families':
        return ['Arial', 'Courier New', 'Menlo', 'Monaco', 'No Such Font', 'Zapfino'];
      case 'take_open_requests':
        return mock.openRequests.splice(0);
      case 'plugin:menu|new':
        return [Math.floor(Math.random() * 1e9), args.options?.id ?? 'x'];
      default:
        return null;
    }
  },
  { shouldMockEvents: true },
);

// Binary writes pass path and bytes outside the JSON payload, which mockIPC does not expose.
const internals = (window as any).__TAURI_INTERNALS__;
const invoke = internals.invoke;
internals.invoke = (cmd: string, args: unknown, options?: { headers?: Record<string, string> }) => {
  if (cmd !== 'plugin:fs|write_file') return invoke(cmd, args, options);
  const path = decodeURIComponent(new Headers(options?.headers).get('path')!);
  mock.files.set(path, args as Uint8Array);
  return Promise.resolve(null);
};
