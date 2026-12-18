import { t } from '../core/i18n';
import { hasUnsavedText } from '../core/tabs';
import type { Command } from '../ui/commands';
import type { KubeEdit } from './kube-edit';
import type { KubeTabs } from './kube-tabs';

/** Opening objects of a cluster and changing single entries. */
export function kubeCommands(kubeTabs: KubeTabs, kubeEdit: KubeEdit): Command[] {
  return [
    {
      id: 'openKube', label: t('Aus Kubernetes öffnen …', 'Open from Kubernetes …'), run: kubeTabs.openKube,
      menu: { in: 'kube', group: 0, order: 10 }, toolbar: { icon: 'cloud-download', group: 0, order: 30 },
    },
    {
      id: 'editEntry', label: t('Eintrag bearbeiten / Bearbeiten beenden', 'Edit Entry / Stop Editing'), run: kubeEdit.toggleEdit,
      enabled: ({ document }) => document?.origin?.key !== undefined, menu: { in: 'kube', group: 1, order: 10 },
    },
    {
      id: 'writeEntry', label: t('In den Cluster schreiben …', 'Write to Cluster …'), run: kubeEdit.writeActive,
      enabled: ({ document }) => document?.editing !== undefined && hasUnsavedText(document), menu: { in: 'kube', group: 1, order: 20 },
    },
    { id: 'kubeBackups', label: t('Cluster-Backups …', 'Cluster Backups …'), run: kubeEdit.showBackups, menu: { in: 'kube', group: 2, order: 10 } },
  ];
}
