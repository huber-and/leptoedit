import type { Comparing } from '../compare/comparing';
import { t } from '../core/i18n';
import type { Tabs } from '../core/tabs';
import type { Command } from '../ui/commands';
import type { Documents } from './documents';
import { pickFiles } from './files';

/** Opening, closing, saving and reloading tabs. */
export function documentCommands({ tabs, documents, comparing, newTab }: {
  tabs: Tabs;
  documents: Documents;
  comparing: () => Comparing;
  newTab: () => void;
}): Command[] {
  return [
    { id: 'new', label: t('Neuer Tab', 'New Tab'), keys: 'CmdOrCtrl+N', run: newTab, menu: { in: 'file', group: 0, order: 10 }, toolbar: { icon: 'new-file', group: 0, order: 10 } },
    {
      id: 'open', label: t('Öffnen …', 'Open …'), keys: 'CmdOrCtrl+O', run: async () => documents.openPaths(await pickFiles()),
      menu: { in: 'file', group: 0, order: 20 }, toolbar: { icon: 'folder-opened', group: 0, order: 20 },
    },
    {
      id: 'close', label: t('Tab schließen', 'Close Tab'), keys: 'CmdOrCtrl+W', inComparison: true,
      run: () => (comparing().current ? comparing().closeComparison() : documents.closeTab(tabs.active)),
      menu: { in: 'file', group: 1, order: 10 },
    },
    {
      id: 'closeOthers', label: t('Andere Tabs schließen', 'Close Other Tabs'), enabled: ({ tabCount }) => tabCount > 1,
      run: () => documents.closeTabs(tabs.all.filter((tab) => tab !== tabs.active)), menu: { in: 'file', group: 1, order: 20 },
    },
    { id: 'closeAll', label: t('Alle Tabs schließen', 'Close All Tabs'), run: () => documents.closeTabs([...tabs.all]), menu: { in: 'file', group: 1, order: 30 } },
    {
      id: 'save', label: t('Sichern', 'Save'), keys: 'CmdOrCtrl+S',
      enabled: ({ document }) => document?.origin === undefined && !document?.follower,
      inComparison: ({ canSave }) => canSave,
      run: () => (comparing().current ? comparing().saveCompared() : documents.saveTab(tabs.active, false)),
      menu: { in: 'file', group: 2, order: 10 }, toolbar: { icon: 'save', group: 0, order: 40 },
    },
    {
      id: 'saveAs', label: t('Sichern unter …', 'Save As …'), keys: 'CmdOrCtrl+Shift+S', run: () => documents.saveTab(tabs.active, true),
      menu: { in: 'file', group: 2, order: 20 },
    },
    {
      id: 'reload', label: t('Neu laden', 'Reload'), enabled: ({ tab, document }) => tab.outdated === true || document?.origin !== undefined,
      run: documents.reloadActive, menu: { in: 'file', group: 2, order: 30 }, toolbar: { icon: 'refresh', group: 0, order: 50 },
    },
    {
      id: 'hex', label: t('Hex-Ansicht umschalten', 'Toggle Hex View'), keys: 'CmdOrCtrl+Shift+H', run: documents.toggleHex,
      pressed: ({ tab }) => tab.kind === 'hex', menu: { in: 'view', group: 0, order: 10 }, toolbar: { icon: 'file-binary', group: 5, order: 10 },
    },
  ];
}
