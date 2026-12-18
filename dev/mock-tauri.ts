// Stands in for the Tauri backend when the page runs in a plain browser (`npm run dev`).
// Loaded in development only; `window.__mock` lets a test script steer dialogs and files.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

/** The ids of the menu entries by their resource number. */
const menuIds: string[] = [];

const mock = {
  files: new Map<string, Uint8Array>(),
  /** Set an entry to pretend another program wrote the file. */
  modified: new Map<string, number>(),
  openRequests: [] as string[],
  recent: [] as string[],
  /** Entries of the menu "Zuletzt geöffnet" with their actions. */
  recentMenu: [] as Array<{ text?: string; handler?: { onmessage: (id: string) => void } }>,
  /** Entries of the menu created last, for example the context menu of a tab. */
  lastMenu: [] as unknown[],
  /** Commands that are disabled in the menu of the app. */
  disabledInMenu: new Set<string>(),
  clipboard: '',
  /** Objects by context and namespace. */
  kube: {
    test: {
      default: [
        { kind: 'ConfigMap', metadata: { name: 'app' }, data: { 'app.properties': 'url=http://test\nretries=3\ndebug=true\n', level: 'DEBUG' } },
        { kind: 'ConfigMap', metadata: { name: 'gone' } },
        { kind: 'Secret', metadata: { name: 'db' }, type: 'Opaque', data: { user: btoa('shop'), password: btoa('test-only'), keystore: btoa('\x00\xff\x01') } },
      ],
      shop: [],
    },
    prod: {
      default: [
        { kind: 'ConfigMap', metadata: { name: 'app' }, data: { level: 'INFO', 'app.properties': 'url=http://prod\nretries=3\ndebug=false\n' } },
        { kind: 'Secret', metadata: { name: 'db' }, type: 'Opaque', data: { user: btoa('shop'), password: btoa('other'), keystore: btoa('\x00\xff\x01') } },
      ],
    },
    restricted: { default: [{ kind: 'ConfigMap', metadata: { name: 'app' }, data: { level: 'WARN' } }] },
  } as Record<string, Record<string, Array<{ kind: string; metadata: { name: string }; type?: string; data?: Record<string, string> }>>>,
  pods: {
    default: [
      { name: 'shop-7d9f-x2k4', state: 'Running', containers: [{ name: 'app', init: false, restarts: 3, previous: true, started: null }] },
      { name: 'shop-7d9f-p7m2', state: 'Running', containers: [{ name: 'app', init: false, restarts: 0, previous: false, started: null }] },
      { name: 'web-5c6b-q8zt', state: 'CrashLoopBackOff', containers: [
        { name: 'nginx', init: false, restarts: 0, previous: false, started: null }, { name: 'proxy', init: false, restarts: 0, previous: false, started: null }, { name: 'migrate', init: true, restarts: 0, previous: false, started: null },
      ] },
    ],
  } as Record<string, Array<{ name: string; state: string; containers: unknown[] }>>,
  /** Logs by container, with times in front. The key of the earlier run ends with `-previous`. */
  podLogs: {
    app: '2026-12-16T10:00:00.1Z 2026-12-16 10:00:00.100 INFO [main] shop.App started\n2026-12-16T10:00:01.5Z 2026-12-16 10:00:01.500 ERROR [http-1] shop.Order failed\n2026-12-16T10:00:01.5Z java.lang.IllegalStateException: no stock\n2026-12-16T10:00:01.5Z \tat shop.Order.place(Order.java:42)\n',
    // One pod after the other, as kubectl does it.
    'app=shop': [
      ['7d9f-x2k4', '10:00:00.1Z 2026-12-16 10:00:00.100 INFO [main] shop.App started'],
      ['7d9f-x2k4', '10:00:01.5Z 2026-12-16 10:00:01.500 ERROR [http-1] shop.Order failed'],
      ['7d9f-x2k4', '10:00:01.5Z java.lang.IllegalStateException: no stock'],
      ['7d9f-x2k4', '10:00:01.7Z \tat shop.Order.place(Order.java:42)'],
      ['7d9f-p7m2', '10:00:00.3Z 2026-12-16 10:00:00.300 INFO [main] shop.App started'],
      ['7d9f-p7m2', '10:00:01.6Z 2026-12-16 10:00:01.600 WARN [http-4] shop.Order slow'],
    ].map(([pod, line]) => `[pod/shop-${pod}/app] 2026-12-16T${line}\n`).join(''),
    'app-previous': '2026-12-16T09:00:00Z 2026-12-16 09:00:00.000 ERROR [main] shop.App out of memory\n',
  } as Record<string, string>,
  follows: new Map<number, { send: (event: unknown) => void; request: Record<string, unknown> }>(),
  backups: [] as Array<{ id: string; time: number; place: Record<string, string>; object: unknown }>,
  /** Version the update check finds. */
  newVersion: sessionStorage.getItem('mock-version'),
  /** Answers for the next dialogs, in order. */
  answers: [] as unknown[],
  log: [] as string[],
};
(window as unknown as { __mock: typeof mock }).__mock = mock;
// Survives a reload, so that settings read at the start can be tried as well.
const storedSettings = sessionStorage.getItem('mock-settings');
if (storedSettings) mock.files.set('/config/settings.json', new TextEncoder().encode(storedSettings));

const handles: Array<{ path: string; offset: number }> = [];

mockWindows('main');
mockIPC(
  (cmd, payload) => {
    const args = (payload ?? {}) as Record<string, any>;
    mock.log.push(cmd);
    switch (cmd) {
      case 'plugin:app|version':
        return '0.1.0';
      case 'plugin:updater|check':
        return mock.newVersion && { rid: 99, currentVersion: '0.1.0', version: mock.newVersion, rawJson: {} };
      case 'plugin:updater|download':
        for (const data of [{ event: 'Started', data: { contentLength: 100 } }, { event: 'Progress', data: { chunkLength: 40 } }]) args.onEvent.onmessage(data);
        return new Promise((resolve) => setTimeout(() => resolve(98), 1500));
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
      case 'kube_contexts':
        if (args.kubectl === '/missing') throw 'kubectl not found: /missing';
        return { current: 'test', contexts: Object.keys(mock.kube).map((name) => ({ name, namespace: 'default' })) };
      case 'kube_namespaces':
        if (args.context === 'restricted') throw 'Error from server (Forbidden): namespaces is forbidden';
        return Object.keys(mock.kube[args.context]!);
      case 'kube_names':
      case 'kube_object': {
        const objects = (mock.kube[args.context]![args.namespace] ?? []).filter(({ kind }) => kind === args.kind);
        if (cmd === 'kube_names') return objects.map(({ metadata }) => metadata.name);
        const object = objects.find(({ metadata }) => metadata.name === args.name);
        if (!object || args.name === 'gone') throw `Error from server (NotFound): "${args.name}" not found`;
        return JSON.stringify(object);
      }
      case 'kube_pods':
        return (mock.pods[args.namespace] ?? []).filter(({ name }) => !args.selector || name.startsWith(args.selector.split('=')[1]));
      case 'kube_deployments':
        return args.namespace === 'default' ? [{ name: 'shop', ready: 2, wanted: 2, selector: 'app=shop', containers: 1 }] : [];
      case 'kube_log':
        return mock.podLogs[args.request.target.selector ?? args.request.target.pod.container + (args.request.target.pod.previous ? '-previous' : '')] ?? '';
      case 'kube_follow':
        mock.follows.set(args.id, { send: (event) => args.channel.onmessage(event), request: args.request });
        return null;
      case 'kube_unfollow':
        mock.follows.delete(args.id);
        return null;
      case 'kube_write': {
        const { context, namespace, kind, name, key, expected, value } = args.change;
        if (context === 'restricted') throw 'Error from server (Forbidden): configmaps "app" is forbidden';
        const object = mock.kube[context]![namespace]!.find((item) => item.kind === kind && item.metadata.name === name)!;
        if ((object.data?.[key] ?? null) !== expected) return structuredClone(object);
        mock.backups.unshift({ id: String(mock.backups.length), time: Date.now(), place: { context, namespace, kind, name, key }, object: structuredClone(object) });
        (object.data ??= {})[key] = value;
        return null;
      }
      case 'sort_formats': {
        const folder = '/config/sort-orders';
        const files = [...mock.files]
          .filter(([path]) => path.startsWith(`${folder}/`) && /\.ya?ml$/i.test(path))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([path, bytes]) => ({ name: path.slice(folder.length + 1), path, text: new TextDecoder().decode(bytes) }));
        return { folder, files, problems: [] };
      }
      case 'open_sort_formats':
        return null;
      case 'kube_backups':
        return mock.backups.map(({ id, time, place }) => ({ id, time, place }));
      case 'kube_backup':
        return mock.backups.find(({ id }) => id === args.id)!.object;
      case 'delete_kube_backups':
        mock.backups = [];
        return null;
      case 'recent_files':
        return [...mock.recent];
      case 'remember_file':
        mock.recent = [args.path, ...mock.recent.filter((path) => path !== args.path)].slice(0, 10);
        return [...mock.recent];
      case 'clear_recent':
        return (mock.recent = []);
      case 'allow_recent':
        if (mock.files.has(args.path)) return true;
        mock.recent = mock.recent.filter((path) => path !== args.path);
        return false;
      case 'plugin:menu|items':
        return mock.recentMenu.map((_, index) => [index, String(index), 'MenuItem']);
      case 'plugin:menu|remove':
        mock.recentMenu.pop();
        return null;
      case 'plugin:menu|append':
        mock.recentMenu.push(...args.items);
        return null;
      case 'take_open_requests':
        return mock.openRequests.splice(0);
      case 'plugin:menu|new':
        if (args.kind === 'Menu') mock.lastMenu = args.options?.items ?? [];
        menuIds.push(args.options?.id ?? 'x');
        return [menuIds.length - 1, menuIds.at(-1)];
      case 'plugin:menu|set_enabled':
        if (args.enabled) mock.disabledInMenu.delete(menuIds[args.rid]!);
        else mock.disabledInMenu.add(menuIds[args.rid]!);
        return null;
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
  if (cmd !== 'save_file') return invoke(cmd, args, options);
  const path = decodeURIComponent(new Headers(options?.headers).get('path')!);
  mock.files.set(path, args as Uint8Array);
  return Promise.resolve(null);
};
