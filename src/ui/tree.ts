import { errorText } from '../core/app';
import { t } from '../core/i18n';
import { element } from './statusbar';

export interface TreeNode<T> {
  readonly label: string;
  /** Shown behind the label. */
  readonly detail?: string;
  readonly icon?: string;
  /** Present on nodes that can be opened. Called once, or again after a failure. */
  readonly load?: () => Promise<TreeChildren<T>>;
  /** Present on nodes that can be chosen. */
  readonly value?: T;
}

export interface TreeChildren<T> {
  readonly nodes: ReadonlyArray<TreeNode<T>>;
  /** A field below the nodes that adds one by its name. */
  readonly add?: { readonly label: string; readonly create: (name: string) => TreeNode<T> };
}

interface Item<T> {
  readonly node: TreeNode<T>;
  readonly parent?: Item<T>;
  readonly level: number;
  readonly element: HTMLLIElement;
  readonly group?: HTMLUListElement;
  readonly check?: HTMLInputElement;
  children?: Item<T>[];
  opening?: Promise<void>;
}

/** A tree whose branches are loaded when they are opened and whose nodes with a value can be ticked. Works with mouse and keyboard. */
export class Tree<T> {
  readonly element = element('ul', 'tree');
  private readonly roots: Item<T>[];
  private readonly selected = new Set<Item<T>>();
  private typed = '';
  private typedAt = 0;

  constructor(
    label: string,
    nodes: ReadonlyArray<TreeNode<T>>,
    private readonly handlers: { onChange: () => void; onSubmit: () => void },
  ) {
    this.element.setAttribute('role', 'tree');
    this.element.setAttribute('aria-label', label);
    this.element.setAttribute('aria-multiselectable', 'true');
    this.roots = nodes.map((node) => this.createItem(node, undefined));
    this.element.append(...this.roots.map((item) => item.element));
    if (this.roots[0]) this.roots[0].element.tabIndex = 0;
    this.element.addEventListener('keydown', (event) => this.onKey(event));
  }

  /** In the order in which they were ticked. */
  get values(): T[] {
    return [...this.selected].map(({ node }) => node.value!);
  }

  focus(): void {
    this.element.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }

  /** Opens the branches along the labels, as far as they exist, and puts the focus there. */
  async open(path: readonly string[]): Promise<void> {
    let items: Item<T>[] | undefined = this.roots;
    for (const label of path) {
      const item: Item<T> | undefined = items?.find(({ node }) => node.label === label);
      if (!item) return;
      const before = document.activeElement;
      await this.expand(item);
      // The user may have moved on while the branch was loading.
      if (document.activeElement === before && this.element.contains(before)) this.focusItem(item);
      items = item.children;
    }
  }

  private createItem(node: TreeNode<T>, parent: Item<T> | undefined): Item<T> {
    const level = (parent?.level ?? 0) + 1;
    const row = element('div', 'tree-row');
    const chevron = element('span', `tree-chevron${node.load ? ' codicon codicon-chevron-right' : ''}`);
    const label = element('span', 'tree-label', node.label);
    label.title = node.label;
    let check: HTMLInputElement | undefined;
    if (node.value !== undefined) {
      check = element('input');
      check.type = 'checkbox';
      check.tabIndex = -1;
      check.setAttribute('aria-hidden', 'true');
    }
    row.append(chevron, ...(check ? [check] : []), ...(node.icon ? [element('span', `codicon codicon-${node.icon}`)] : []), label);
    if (node.detail) row.append(element('span', 'tree-detail', node.detail));
    const li = element('li');
    li.setAttribute('role', 'treeitem');
    li.setAttribute('aria-level', String(level));
    li.setAttribute('aria-label', node.label);
    li.style.setProperty('--level', String(level));
    li.tabIndex = -1;
    li.append(row);
    let group: HTMLUListElement | undefined;
    if (node.load) {
      group = element('ul');
      group.setAttribute('role', 'group');
      group.hidden = true;
      li.setAttribute('aria-expanded', 'false');
      li.append(group);
    }
    if (node.value !== undefined) li.setAttribute('aria-selected', 'false');
    const item: Item<T> = { node, parent, level, element: li, group, check };
    if (node.load && node.value !== undefined) {
      // A click on the row ticks it, so the arrow alone opens and closes.
      chevron.addEventListener('click', (event) => {
        event.stopPropagation();
        this.focusItem(item);
        this.toggle(item);
      });
      chevron.addEventListener('dblclick', (event) => event.stopPropagation());
    }
    row.addEventListener('click', () => {
      this.focusItem(item);
      this.use(item);
    });
    row.addEventListener('dblclick', () => {
      if (node.value === undefined) return;
      this.tick(item, true);
      this.handlers.onSubmit();
    });
    return item;
  }

  private isOpen(item: Item<T>): boolean {
    return item.group !== undefined && !item.group.hidden;
  }

  private async expand(item: Item<T>): Promise<void> {
    const { group, node } = item;
    if (!group || !node.load) return;
    this.setOpen(item, true);
    if (!item.children) {
      // Two callers wait for the same answer.
      item.opening ??= this.loadChildren(item, group, node.load).finally(() => (item.opening = undefined));
      await item.opening;
    }
  }

  private async loadChildren(item: Item<T>, group: HTMLUListElement, load: NonNullable<TreeNode<T>['load']>): Promise<void> {
    const note = (text: string, className = '') => {
      const li = element('li', `tree-note ${className}`, text);
      li.setAttribute('role', 'none');
      li.style.setProperty('--level', String(item.level + 1));
      return li;
    };
    group.replaceChildren(note(t('Wird geladen …', 'Loading …')));
    try {
      const { nodes, add } = await load();
      const children = nodes.map((node) => this.createItem(node, item));
      item.children = children;
      group.replaceChildren(...children.map((child) => child.element));
      if (!add) {
        if (children.length === 0) group.append(note(t('Hier gibt es keine.', 'There are none here.')));
        return;
      }
      const input = element('input');
      input.type = 'text';
      input.spellcheck = false;
      input.placeholder = add.label;
      input.setAttribute('aria-label', add.label);
      const field = note('');
      field.append(input);
      group.append(field);
      input.addEventListener('keydown', (event) => {
        // The keys of the tree do not apply here, and Enter must not submit the form.
        event.stopPropagation();
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        let child = children.find(({ node }) => node.label === name);
        if (!child) {
          child = this.createItem(add.create(name), item);
          children.push(child);
          field.before(child.element);
        }
        input.value = '';
        this.focusItem(child);
        void this.expand(child);
      });
    } catch (error) {
      group.replaceChildren(note(errorText(error), 'error'));
    }
  }

  private collapse(item: Item<T>): void {
    this.setOpen(item, false);
    // The focus must not stay on something that is no longer visible.
    if (item.element.contains(document.activeElement)) this.focusItem(item);
  }

  private setOpen(item: Item<T>, open: boolean): void {
    item.group!.hidden = !open;
    item.element.setAttribute('aria-expanded', String(open));
    item.element.querySelector('.tree-chevron')!.className = `tree-chevron codicon codicon-chevron-${open ? 'down' : 'right'}`;
  }

  /** What a click does: a node with a value is ticked, any other opens or closes. */
  private use(item: Item<T>): void {
    if (item.node.value !== undefined) this.tick(item, !this.selected.has(item));
    else this.toggle(item);
  }

  private toggle(item: Item<T>): void {
    if (this.isOpen(item)) this.collapse(item);
    else void this.expand(item);
  }

  private tick(item: Item<T>, ticked: boolean): void {
    if (ticked) this.selected.add(item);
    else this.selected.delete(item);
    item.check!.checked = ticked;
    item.element.setAttribute('aria-selected', String(ticked));
    this.handlers.onChange();
  }

  private setTabStop(item: Item<T>): void {
    for (const other of this.element.querySelectorAll<HTMLElement>('[role=treeitem][tabindex="0"]')) other.tabIndex = -1;
    item.element.tabIndex = 0;
  }

  private focusItem(item: Item<T>): void {
    this.setTabStop(item);
    item.element.focus({ preventScroll: true });
    item.element.querySelector('.tree-row')!.scrollIntoView({ block: 'nearest' });
  }

  private visible(items = this.roots): Item<T>[] {
    return items.flatMap((item) => [item, ...(this.isOpen(item) ? this.visible(item.children ?? []) : [])]);
  }

  private onKey(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const items = this.visible();
    const index = items.findIndex((item) => item.element === document.activeElement);
    const item = items[index];
    if (!item) return;
    if (event.key.length > 1) this.typed = '';
    const move = (to: Item<T> | undefined) => {
      if (to) this.focusItem(to);
    };
    switch (event.key) {
      case 'ArrowDown':
        move(items[index + 1]);
        break;
      case 'ArrowUp':
        move(items[index - 1]);
        break;
      case 'Home':
        move(items[0]);
        break;
      case 'End':
        move(items.at(-1));
        break;
      case 'ArrowRight':
        if (this.isOpen(item)) move(item.children?.[0]);
        else void this.expand(item);
        break;
      case 'ArrowLeft':
        if (this.isOpen(item)) this.collapse(item);
        else move(item.parent);
        break;
      case 'Enter':
        // Opens at once what the focus is on, unless something was ticked before.
        if (item.node.value !== undefined && this.selected.size === 0) this.tick(item, true);
        if (item.node.value !== undefined) this.handlers.onSubmit();
        else this.use(item);
        break;
      case ' ':
        this.use(item);
        break;
      default:
        if (event.key.length !== 1) return;
        move(this.startingWith(event.key, items, index));
    }
    event.preventDefault();
  }

  /** Typing the first letters jumps to the next node that begins with them. */
  private startingWith(key: string, items: Item<T>[], index: number): Item<T> | undefined {
    const now = performance.now();
    this.typed = (now - this.typedAt < 800 ? this.typed : '') + key.toLowerCase();
    this.typedAt = now;
    const from = this.typed.length > 1 ? index : index + 1;
    return [...items.slice(from), ...items.slice(0, from)].find(({ node }) => node.label.toLowerCase().startsWith(this.typed));
  }
}
