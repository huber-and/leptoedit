import { errorText } from './app';
import { t } from './i18n';
import type { Kube, KubeContexts, KubeRef } from './kube';
import { KUBE_KINDS, type KubeKind } from './kube-text';
import { element, labelled } from './statusbar';
import type { DocumentTab } from './tabs';

export type KubeSide = { readonly tab: DocumentTab } | { readonly object: KubeRef };

/** The last choice, for this session only. A cluster's names are not written down anywhere. */
const last: Partial<Record<'left' | 'right', KubeRef>> = {};

/**
 * Asks for two objects, or for one and an open tab, and loads them. The dialog stays until that has worked,
 * so a failure can be corrected right there. Resolves to undefined when cancelled.
 */
export function pickKubeSides<T>(
  kube: Kube,
  config: KubeContexts,
  documents: DocumentTab[],
  load: (left: KubeSide, right: KubeSide) => Promise<T>,
): Promise<T | undefined> {
  const dialog = element('dialog', 'kube-picker');
  const form = element('form');
  form.method = 'dialog';

  const submit = element('button', 'primary', t('Vergleichen', 'Compare'));
  submit.value = 'ok';
  const cancel = element('button', '', t('Abbrechen', 'Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());

  const status = element('p', 'kube-status');
  status.setAttribute('role', 'status');
  const validate = () => {
    status.textContent = '';
    const [a, b] = [left.read(), right.read()];
    submit.disabled = !a || !b || JSON.stringify(key(a)) === JSON.stringify(key(b)) || ('tab' in a && 'tab' in b);
  };
  const left = sidePicker(t('Links', 'Left'), kube, config, documents, last.left, () => {
    validate();
    const chosen = left.read();
    if (chosen && 'object' in chosen) right.suggest(chosen.object);
  });
  const right = sidePicker(t('Rechts', 'Right'), kube, config, documents, last.right ?? last.left, () => validate(), {
    name: !last.right || last.right.name === last.left?.name,
    kind: !last.right || last.right.kind === last.left?.kind,
  });

  const sides = element('div', 'kube-sides');
  sides.append(left.node, right.node);
  const actions = element('div', 'actions');
  actions.append(cancel, submit);
  form.append(element('h2', '', t('Kubernetes-Objekte vergleichen', 'Compare Kubernetes Objects')), sides, status, actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    let result: T | undefined;
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const [a, b] = [left.read(), right.read()];
      if (!a || !b) return;
      if ('object' in a) last.left = a.object;
      if ('object' in b) last.right = b.object;
      sides.inert = submit.disabled = true;
      status.className = 'kube-status';
      status.textContent = t('Wird geladen …', 'Loading …');
      load(a, b).then(
        (loaded) => {
          if (!dialog.open) return;
          result = loaded;
          dialog.close();
        },
        (error: unknown) => {
          sides.inert = submit.disabled = false;
          status.className = 'kube-status error';
          status.textContent = errorText(error);
        },
      );
    });
    dialog.showModal();
    left.start();
    right.start();
    validate();
  });

  function key(side: KubeSide): unknown {
    return 'tab' in side ? documents.indexOf(side.tab) : Object.values(side.object);
  }
}

function sidePicker(
  title: string,
  kube: Kube,
  config: KubeContexts,
  documents: DocumentTab[],
  previous: KubeRef | undefined,
  onChange: () => void,
  /** What still goes along with the other side. Ends with a choice by hand. */
  follows = { name: false, kind: false },
) {
  const node = element('fieldset');
  const source = element('select');
  const namespaces = element('select');
  // For accounts that may not list the namespaces.
  const typed = element('input');
  typed.type = 'text';
  typed.spellcheck = false;
  typed.hidden = true;
  const kind = element('select');
  const names = element('select');
  const status = element('p', 'kube-status');
  status.setAttribute('role', 'status');

  const clusters = element('optgroup');
  clusters.label = t('Cluster (Kontext)', 'Cluster (context)');
  clusters.append(...config.contexts.map(({ name }, index) => new Option(name, `c${index}`)));
  const tabs = element('optgroup');
  tabs.label = t('Offene Tabs', 'Open tabs');
  tabs.append(...documents.map((tab, index) => new Option(tab.title, `t${index}`)));
  source.append(clusters, ...(documents.length ? [tabs] : []));
  const start = [previous?.context, config.current].map((name) => config.contexts.findIndex((context) => context.name === name)).find((index) => index >= 0) ?? 0;
  source.value = `c${start}`;
  for (const value of KUBE_KINDS) kind.add(new Option(value));
  kind.value = previous?.kind ?? 'ConfigMap';

  const place = labelled('Namespace', namespaces);
  place.append(typed);
  const details = element('div');
  details.append(place, labelled(t('Art', 'Kind'), kind), labelled('Name', names));
  node.append(element('legend', '', title), labelled(t('Quelle', 'Source'), source), details, status);

  /** Answers that arrive after the next choice are dropped. */
  let round = 0;
  let suggested = previous?.name;
  const context = () => (source.value.startsWith('c') ? config.contexts[Number(source.value.slice(1))] : undefined);
  const namespace = () => (typed.hidden ? namespaces.value : typed.value.trim());

  function wait(select: HTMLSelectElement): number {
    select.replaceChildren();
    select.disabled = true;
    status.className = 'kube-status';
    status.textContent = t('Wird geladen …', 'Loading …');
    return ++round;
  }
  function fill(select: HTMLSelectElement, values: string[], preferred: Array<string | undefined>): void {
    select.replaceChildren(...values.map((value) => new Option(value, value)));
    select.disabled = values.length === 0;
    const choice = preferred.find((value) => value !== undefined && values.includes(value));
    if (choice !== undefined) select.value = choice;
    status.textContent = '';
  }
  function fail(error: unknown): void {
    status.className = 'kube-status error';
    status.textContent = errorText(error);
  }

  async function loadNamespaces(wanted?: string): Promise<void> {
    const chosen = context();
    details.hidden = !chosen;
    if (!chosen) {
      round++;
      status.textContent = '';
      return onChange();
    }
    names.replaceChildren();
    const mine = wait(namespaces);
    onChange();
    try {
      const values = await kube.namespaces(chosen.name);
      if (mine !== round) return;
      typed.hidden = true;
      namespaces.hidden = false;
      fill(namespaces, values, [wanted, chosen.namespace, 'default']);
    } catch (error) {
      if (mine !== round) return;
      if (!/forbidden/i.test(errorText(error))) return fail(error);
      typed.hidden = false;
      namespaces.hidden = true;
      namespaces.disabled = false;
      typed.value = wanted ?? chosen.namespace;
    }
    await loadNames();
  }

  async function loadNames(): Promise<void> {
    const mine = wait(names);
    onChange();
    try {
      const values = await kube.names({ context: context()!.name, namespace: namespace(), kind: kind.value as KubeKind });
      if (mine !== round) return;
      fill(names, values, [suggested]);
      if (values.length === 0) status.textContent = t('Hier gibt es keine.', 'There are none here.');
    } catch (error) {
      if (mine === round) fail(error);
    }
    onChange();
  }

  source.addEventListener('change', () => void loadNamespaces(namespace() || undefined));
  namespaces.addEventListener('change', () => void loadNames());
  typed.addEventListener('change', () => void loadNames());
  // Enter would submit the form with the names of the old namespace.
  typed.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void loadNames();
  });
  kind.addEventListener('change', () => {
    follows.kind = false;
    void loadNames();
  });
  names.addEventListener('change', () => {
    suggested = names.value;
    follows.name = false;
    onChange();
  });

  return {
    node,
    start: () => void loadNamespaces(previous?.namespace),
    /** The other side's object is usually wanted here as well. */
    suggest(other: KubeRef): void {
      if (follows.name) suggested = other.name;
      if (follows.kind && kind.value !== other.kind) {
        kind.value = other.kind;
        if (context() && !namespaces.disabled) void loadNames();
        return;
      }
      if (!follows.name) return;
      if ([...names.options].some((option) => option.value === other.name)) names.value = other.name;
      onChange();
    },
    read(): KubeSide | undefined {
      if (!context()) return { tab: documents[Number(source.value.slice(1))]! };
      if (!names.value) return undefined;
      return { object: { context: context()!.name, namespace: namespace(), kind: kind.value as KubeKind, name: names.value } };
    },
  };
}
