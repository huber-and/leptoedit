import { locale, t } from '../core/i18n';
import type { KubeBackup } from './kube';
import { describeObject } from './kube-text';
import { element } from '../ui/statusbar';

/** Lists the backups. Resolves to the one to restore, to `delete` for all, or to undefined when cancelled. */
export function pickBackup(backups: readonly KubeBackup[]): Promise<KubeBackup | 'delete' | undefined> {
  const dialog = element('dialog', 'kube-backups');
  const form = element('form');
  form.method = 'dialog';
  const list = element('select');
  list.size = 10;
  list.setAttribute('aria-label', t('Cluster-Backups', 'Cluster backups'));
  for (const { time, place } of backups) {
    const when = time === null ? '?' : new Date(time).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' });
    list.add(new Option(`${when} · ${place ? describeObject(place) : t('nicht lesbar', 'not readable')}`));
  }
  list.selectedIndex = 0;

  const remove = element('button', '', t('Alle löschen …', 'Delete All …'));
  // Not a submit button: as the first one it would answer the Enter key.
  remove.type = 'button';
  remove.addEventListener('click', () => dialog.close('delete'));
  const cancel = element('button', '', t('Schließen', 'Close'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const restore = element('button', 'primary', t('Wiederherstellen …', 'Restore …'));
  restore.value = 'restore';
  list.addEventListener('dblclick', () => form.requestSubmit(restore));
  const actions = element('div', 'actions');
  actions.append(remove, element('span', 'toolbar-space'), cancel, restore);
  const note = element('p', 'hint', t(
    'Jedes Backup zeigt den Stand vor einer Änderung. Wiederhergestellt wird nur der geänderte Eintrag, nach einem Vergleich. Secrets sind in den Backups nicht verschlüsselt.',
    'Each backup is the state before a change. Only the changed entry is restored, after a comparison. Secrets are not encrypted in the backups.',
  ));
  form.append(element('h2', '', t('Cluster-Backups', 'Cluster Backups')), list, note, actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (dialog.returnValue === 'delete') resolve('delete');
      else resolve(dialog.returnValue === 'restore' ? backups[list.selectedIndex] : undefined);
    });
    dialog.showModal();
    list.focus();
  });
}
