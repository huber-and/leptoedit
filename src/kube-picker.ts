import { errorText } from './app';
import { t } from './i18n';
import type { Kube, KubeContexts, KubeRef } from './kube';
import { KUBE_KINDS, type KubeKind } from './kube-text';
import { element } from './statusbar';
import { Tree, type TreeChildren, type TreeNode } from './tree';

/** Where the last object came from, for this session only. The names of a cluster are not written down anywhere. */
let last: KubeRef | undefined;

/**
 * Asks for objects of a cluster and loads them. The dialog stays until that has worked, so a failure can be
 * corrected right there. Resolves to undefined when cancelled.
 */
export function pickKubeObjects<T>(kube: Kube, config: KubeContexts, load: (refs: KubeRef[]) => Promise<T>): Promise<T | undefined> {
  const dialog = element('dialog', 'kube-picker');
  const form = element('form');
  form.method = 'dialog';

  const submit = element('button', 'primary');
  submit.value = 'ok';
  const cancel = element('button', '', t('Abbrechen', 'Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const status = element('p', 'kube-status');
  status.setAttribute('role', 'status');

  const update = () => {
    const count = tree.values.length;
    submit.textContent = count > 1 ? t(`${count} öffnen`, `Open ${count}`) : t('Öffnen', 'Open');
    submit.disabled = count === 0;
    status.textContent = '';
  };
  const title = t('Aus Kubernetes öffnen', 'Open from Kubernetes');
  const tree = new Tree<KubeRef>(title, contexts(kube, config), {
    onChange: update,
    onSubmit: () => !submit.disabled && form.requestSubmit(submit),
  });
  update();

  const actions = element('div', 'actions');
  actions.append(cancel, submit);
  form.append(element('h2', '', title), tree.element, status, actions);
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
      const refs = tree.values;
      if (refs.length === 0) return;
      tree.element.inert = submit.disabled = true;
      status.className = 'kube-status';
      status.textContent = t('Wird geladen …', 'Loading …');
      load(refs).then(
        (loaded) => {
          if (!dialog.open) return;
          last = refs.at(-1);
          result = loaded;
          dialog.close();
        },
        (error: unknown) => {
          tree.element.inert = submit.disabled = false;
          status.className = 'kube-status error';
          status.textContent = errorText(error);
        },
      );
    });
    dialog.showModal();
    tree.focus();
    if (last) void tree.open([last.context, last.namespace, groupLabel(last.kind), ...(last.key === undefined ? [] : [last.name])]);
    else if (config.current) void tree.open([config.current]);
  });
}

const groupLabel = (kind: KubeKind) => `${kind}s`;

/** Contexts with their namespaces, kinds, names and entries. */
function contexts(kube: Kube, config: KubeContexts): TreeNode<KubeRef>[] {
  const object = (ref: KubeRef): TreeNode<KubeRef> => ({
    label: ref.name,
    value: ref,
    load: async () => ({ nodes: (await kube.keys(ref)).map((key) => ({ label: key, icon: 'symbol-key', value: { ...ref, key } })) }),
  });
  const group = (place: Omit<KubeRef, 'name' | 'key'>): TreeNode<KubeRef> => ({
    label: groupLabel(place.kind),
    icon: place.kind === 'Secret' ? 'lock' : 'settings',
    load: async () => ({ nodes: (await kube.names(place)).map((name) => object({ ...place, name })) }),
  });
  const namespace = (context: string, name: string): TreeNode<KubeRef> => ({
    label: name,
    icon: 'symbol-namespace',
    load: () => Promise.resolve({ nodes: KUBE_KINDS.map((kind) => group({ context, namespace: name, kind })) }),
  });
  return config.contexts.map(({ name: context, namespace: usual }) => ({
    label: context,
    icon: 'server',
    load: async (): Promise<TreeChildren<KubeRef>> => {
      try {
        return { nodes: (await kube.namespaces(context)).map((name) => namespace(context, name)) };
      } catch (error) {
        if (!/forbidden/i.test(errorText(error))) throw error;
        // Not every account may list the namespaces. It can still name those it knows.
        return {
          nodes: [namespace(context, usual)],
          add: { label: t('Anderer Namespace', 'Other namespace'), create: (name) => namespace(context, name) },
        };
      }
    },
  }));
}
