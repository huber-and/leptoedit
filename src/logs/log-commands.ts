import type { App } from '../core/app';
import { t } from '../core/i18n';
import type { Command } from '../ui/commands';
import { canFollow, type Logs } from './logs';

/** Filtering, reading and following logs. */
export function logCommands(app: App, logs: Logs): Command[] {
  return [
    {
      id: 'filter', label: t('Zeilen filtern …', 'Filter Lines …'), keys: 'CmdOrCtrl+Shift+L', run: logs.toggleFilter,
      enabled: ({ document }) => document !== undefined, pressed: ({ document }) => document?.filter !== undefined,
      menu: { in: 'log', group: 0, order: 10 }, toolbar: { icon: 'filter', group: 3, order: 10 },
    },
    {
      id: 'readableLog', label: t('Lesbare Ansicht (logfmt, JSON, klog)', 'Readable View (logfmt, JSON, klog)'), run: logs.toggleReadable,
      enabled: ({ language }) => language === 'log', pressed: ({ language }) => language === 'log' && app.settings.readableLogs,
      menu: { in: 'log', group: 0, order: 20 }, toolbar: { icon: 'eye', group: 3, order: 20 },
    },
    {
      id: 'foldTraces', label: t('Stacktraces ein-/ausklappen', 'Fold/Unfold Stack Traces'), run: logs.toggleTraces,
      enabled: ({ language }) => language === 'log', pressed: ({ language, document }) => language === 'log' && document?.tracesFolded === true,
      menu: { in: 'log', group: 0, order: 30 }, toolbar: { icon: 'collapse-all', group: 3, order: 30 },
    },
    {
      id: 'follow', label: t('Live mitlesen', 'Follow'), run: logs.toggleFollow,
      enabled: ({ document }) => document !== undefined && canFollow(document), pressed: ({ document }) => document?.follower !== undefined,
      menu: { in: 'log', group: 0, order: 40 }, toolbar: { icon: 'pulse', group: 3, order: 40 },
    },
  ];
}
