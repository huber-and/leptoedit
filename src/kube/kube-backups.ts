import { locale, t } from '../core/i18n';
import type { KubeBackup } from './kube';
import { describeObject } from './kube-text';
import { element } from '../ui/dom';
import { Modal } from '../ui/modal';

/** Lists the backups. Resolves to the one to restore, to `delete` for all, or to undefined when cancelled. */
export function pickBackup(backups: readonly KubeBackup[]): Promise<KubeBackup | 'delete' | undefined> {
  const modal = new Modal('kube-backups');
  const list = element('select');
  list.size = 10;
  list.setAttribute('aria-label', t('Cluster-Backups', 'Cluster backups'));
  for (const { time, place } of backups) {
    const when = time === null ? '?' : new Date(time).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' });
    list.add(new Option(`${when} · ${place ? describeObject(place) : t('nicht lesbar', 'not readable')}`));
  }
  list.selectedIndex = 0;

  // Not a submit button: as the first one it would answer the Enter key.
  const remove = modal.button(t('Alle löschen …', 'Delete All …'), () => modal.dialog.close('delete'));
  const restore = modal.submit(t('Wiederherstellen …', 'Restore …'), 'restore');
  list.addEventListener('dblclick', () => modal.form.requestSubmit(restore));
  const note = element('p', 'hint', t(
    'Jedes Backup zeigt den Stand vor einer Änderung. Wiederhergestellt wird nur der geänderte Eintrag, nach einem Vergleich. Secrets sind in den Backups nicht verschlüsselt.',
    'Each backup is the state before a change. Only the changed entry is restored, after a comparison. Secrets are not encrypted in the backups.',
  ));
  return modal.show(t('Cluster-Backups', 'Cluster Backups'), [list, note, modal.actions(remove, 'space', modal.cancel(t('Schließen', 'Close')), restore)], {
    focus: () => list.focus(),
    result: (value) => (value === 'delete' ? 'delete' : value === 'restore' ? backups[list.selectedIndex] : undefined),
  });
}
