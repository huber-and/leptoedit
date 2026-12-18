import { errorText } from '../core/app';
import { t } from '../core/i18n';
import type { Kube, KubeRef } from './kube';
import { monaco } from '../core/monaco-setup';
import { element } from '../ui/dom';
import { Modal } from '../ui/modal';

/**
 * Shows what will change where and writes it. The dialog stays until that has worked. If somebody else has changed
 * the entry, nothing is written and the dialog shows the new state for another decision. Resolves to whether it was written.
 */
export function confirmWrite(kube: Kube, { ref, before, after, language = 'plaintext', font }: {
  ref: KubeRef;
  /** Undefined when the entry does not exist. */
  before: string | undefined;
  after: string;
  language?: string;
  font: { fontFamily?: string; fontSize?: number };
}): Promise<boolean> {
  const modal = new Modal('kube-write');
  const { dialog, form } = modal;

  const facts = element('dl');
  for (const [name, value] of [
    ['Cluster', ref.context],
    ['Namespace', ref.namespace],
    [ref.kind, ref.name],
    [t('Eintrag', 'Entry'), ref.key ?? ''],
  ] as const) {
    facts.append(element('dt', '', name), element('dd', '', value));
  }
  const container = element('div', 'kube-write-diff');
  const eolNote = element('p', '', t('Die Zeilenenden aller Zeilen ändern sich (LF/CRLF). Der Vergleich zeigt das nicht.', 'The line endings of all lines change (LF/CRLF). The comparison does not show that.'));
  const note = element('p', 'hint', t(
    'Vorher wird ein Backup angelegt. Viele Apps lesen ihre Konfiguration nur beim Start, Pods werden nicht neu gestartet. Helm oder GitOps können die Änderung wieder überschreiben.',
    'A backup is made first. Many apps read their configuration only at their start, and no pods are restarted. Helm or GitOps may overwrite the change again.',
  ));
  const status = element('p', 'kube-status');
  status.setAttribute('role', 'status');

  const submit = modal.submit(t(`In „${ref.context}“ schreiben`, `Write to “${ref.context}”`));
  const cancel = modal.cancel();

  const original = monaco.editor.createModel('', language);
  const modified = monaco.editor.createModel(after, language);
  const show = () => {
    original.setValue(before ?? '');
    eolNote.hidden = !before?.includes('\n') || !after.includes('\n') || before.includes('\r\n') === after.includes('\r\n');
  };
  show();

  let diff: monaco.editor.IStandaloneDiffEditor | undefined;
  let written = false;
  let writing = false;
  const report = (text: string, isError: boolean) => {
    status.className = `kube-status${isError ? ' error' : ''}`;
    status.textContent = text;
  };
  // Once it is under way, the outcome has to be seen.
  dialog.addEventListener('cancel', (event) => writing && event.preventDefault());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (writing) return;
    writing = submit.disabled = cancel.disabled = true;
    report(t('Wird geschrieben …', 'Writing …'), false);
    kube.write(ref, before, after)
      .then(
        (conflict) => {
          if (!conflict) {
            written = true;
            return dialog.close();
          }
          before = conflict.text;
          show();
          submit.textContent = t(`Trotzdem in „${ref.context}“ schreiben`, `Write to “${ref.context}” Anyway`);
          report(
            before === undefined
              ? t('Nicht geschrieben: Den Eintrag gibt es im Cluster nicht mehr.', 'Not written: the entry no longer exists in the cluster.')
              : t('Nicht geschrieben: Der Eintrag wurde inzwischen im Cluster geändert. Links steht jetzt der neue Stand.', 'Not written: the entry has been changed in the cluster meanwhile. The left side now shows the new state.'),
            true,
          );
        },
        (error: unknown) => report(errorText(error), true),
      )
      .finally(() => (writing = submit.disabled = cancel.disabled = false));
  });
  return modal.show(t('In den Cluster schreiben', 'Write to Cluster'), [facts, container, eolNote, note, status, modal.actions(cancel, submit)], {
    focus: () => {
      // Created once the dialog is in the page, so it can measure itself.
      diff = monaco.editor.createDiffEditor(container, {
        ...font, readOnly: true, originalEditable: false, automaticLayout: true, scrollBeyondLastLine: false, contextmenu: false,
        renderMarginRevertIcon: false, renderGutterMenu: false, hideUnchangedRegions: { enabled: true }, ignoreTrimWhitespace: false,
      });
      diff.setModel({ original, modified });
      cancel.focus();
    },
    result: () => {
      diff?.dispose();
      original.dispose();
      modified.dispose();
      return written;
    },
  });
}
