// Runs the whole page in a simulated browser, with the stand-in for the backend that `npm run dev` uses.
import html from '../../index.html?raw';

/** What jsdom lacks. Nothing is laid out there, so elements get a fixed size. */
class NoObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
/** Never answers, so there is no JSON validation and no computed difference. */
class SilentWorker extends EventTarget {
  postMessage(): void {}
  terminate(): void {}
}
Object.assign(globalThis, { ResizeObserver: NoObserver, IntersectionObserver: NoObserver, Worker: SilentWorker });
window.matchMedia ??= (media) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
HTMLElement.prototype.scrollIntoView = () => undefined;
// Without frames Monaco never draws, and the drawing is what needs a real browser.
window.requestAnimationFrame = () => 0;
const canvas = new Proxy({}, { get: (_, name) => (name === 'measureText' ? (text: string) => ({ width: text.length * 8 }) : () => undefined), set: () => true });
HTMLCanvasElement.prototype.getContext = (() => canvas) as never;
Object.assign(HTMLDialogElement.prototype, {
  show(this: HTMLDialogElement) { this.setAttribute('open', ''); },
  showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); },
  close(this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  },
});
for (const [name, value] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetWidth', 1000], ['offsetHeight', 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
}
document.addEventListener('submit', (event) => {
  if (event.defaultPrevented) return;
  const dialog = (event.target as HTMLElement).closest('dialog')!;
  event.preventDefault();
  dialog.returnValue = (event.submitter as HTMLButtonElement).value;
  dialog.close();
});

document.body.innerHTML = /<body[^>]*>([\s\S]*)<script/.exec(html)![1]!;

await import('../../src/start');
const { monaco } = await import('../../src/core/monaco-setup');

interface Mock {
  files: Map<string, Uint8Array>;
  modified: Map<string, number>;
  clipboard: string;
  answers: unknown[];
  log: string[];
  podLogs: Record<string, string>;
  follows: Map<number, { send: (event: unknown) => void; request: Record<string, unknown> }>;
  backups: unknown[];
  disabledInMenu: Set<string>;
  menus: Array<{ text: string; items: string[] }>;
  newVersion: string | null;
  kube: Record<string, Record<string, Array<{ kind: string; data?: Record<string, string> }>>>;
}
export const mock = (window as unknown as { __mock: Mock }).__mock;
export const [editor] = monaco.editor.getEditors() as [import('monaco-editor/editor').editor.IStandaloneCodeEditor];

/** Runs a command the way the command palette does, or the toolbar for those Monaco brings itself. */
export async function run(command: string): Promise<void> {
  const action = editor.getAction(`nabuedit.${command}`);
  if (action) await action.run();
  else document.querySelector<HTMLButtonElement>(`#toolbar [data-command="${command}"]`)!.click();
  await settle();
}

export const settle = (ms = 30) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Another program writes a file. */
export function write(path: string, text: string | Uint8Array): void {
  mock.files.set(path, typeof text === 'string' ? new TextEncoder().encode(text) : text);
  mock.modified.set(path, (mock.modified.get(path) ?? 1) + 1);
}
export const read = (path: string) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(mock.files.get(path));

export async function open(...paths: string[]): Promise<void> {
  mock.answers.push(paths);
  await run('open');
}

/** Types at the end of the active text. */
export function type(text: string): void {
  const model = editor.getModel()!;
  const { endLineNumber: line, endColumn: column } = model.getFullModelRange();
  editor.executeEdits('test', [{ range: new monaco.Range(line, column, line, column), text }]);
}

export const shown = () => editor.getModel()!.getValue();
export const titles = () => [...document.querySelectorAll('.tab')].map((tab) => `${tab.classList.contains('active') ? '*' : ''}${tab.querySelector('.tab-title')!.textContent}`);
export const tab = (title: string) => [...document.querySelectorAll<HTMLElement>('.tab')].find((item) => item.querySelector('.tab-title')!.textContent === title)!;
export async function select(title: string): Promise<void> {
  tab(title).dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  await settle();
}
export const message = () => document.querySelector('.status-message')!.textContent;
export const settings = () => JSON.parse(read('/config/settings.json')) as Record<string, unknown>;

/** Every test starts with one empty tab. */
export async function reset(): Promise<void> {
  mock.answers.length = 0;
  for (let step = 0; step < 3 && (titles().length > 1 || shownText() !== '' || document.querySelector('dialog[open]')); step++) {
    mock.answers.push(...Array.from({ length: 20 }, () => 'Discard'));
    if (document.querySelector('#compare[open]')) {
      mock.answers.splice(0, 1, 'Ok');
      await run('close');
    }
    mock.answers.splice(0, 20, ...Array.from({ length: 20 }, () => 'Discard'));
    await run('closeAll');
  }
  mock.answers.length = 0;
  mock.files.clear();
  mock.modified.clear();
  mock.backups = [];
}
const shownText = () => editor.getModel()?.getValue();
