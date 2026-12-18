import type { Comparing } from '../compare/comparing';
import { t } from '../core/i18n';
import type { CommandContext, Command } from '../ui/commands';
import { canFormat } from './format';
import type { TextActions } from './text-actions';
import { decodeBase64, decodeUrl, encodeBase64 } from './transform';

const structured = ({ language, editable }: CommandContext) => (language === 'json' || language === 'jsonc' || language === 'yaml') && editable;

/** Formatting, sorting and converting text. */
export function formatCommands({ textActions, comparing, cursor, newSortFormat }: {
  textActions: TextActions;
  comparing: () => Comparing;
  cursor: () => { lineNumber: number; column: number } | undefined;
  newSortFormat: () => Promise<void>;
}): Command[] {
  const replacing = (id: string, label: string, change: (text: string) => string | Uint8Array, order: number): Command => ({
    id, label, enabled: ({ editable }) => editable, run: () => textActions.replaceSelection(change), menu: { in: 'convert', group: 1, order },
  });
  return [
    {
      id: 'format', label: t('Dokument formatieren', 'Format Document'), keys: 'Shift+Alt+F', editorAction: false,
      enabled: ({ language, editable }) => language !== undefined && canFormat(language) && editable,
      inComparison: (comparison) => comparison.canFormat,
      run: () => (comparing().current ? comparing().formatComparison() : textActions.formatActive()),
      menu: { in: 'edit', group: 3, order: 10 }, toolbar: { icon: 'list-tree', group: 2, order: 10 },
    },
    {
      id: 'minify', label: t('JSON minifizieren', 'Minify JSON'), enabled: ({ language, editable }) => language === 'json' && editable,
      run: textActions.minifyActive, menu: { in: 'edit', group: 3, order: 20 }, toolbar: { icon: 'fold', group: 2, order: 20 },
    },
    {
      id: 'sortKeys', label: t('Schlüssel sortieren (JSON, YAML)', 'Sort Keys (JSON, YAML)'), enabled: structured,
      run: () => textActions.sortActive(), menu: { in: 'convert', group: 0, order: 10 }, toolbar: { icon: 'sort-precedence', group: 2, order: 30 },
    },
    { id: 'sortKeysBy', label: t('Schlüssel sortieren nach …', 'Sort Keys by …'), enabled: structured, run: textActions.sortBy, menu: { in: 'convert', group: 0, order: 20 } },
    {
      id: 'sortLevel', label: t('Ebene am Cursor sortieren (JSON, YAML)', 'Sort Level at the Cursor (JSON, YAML)'), enabled: structured,
      run: () => textActions.sortActive({ position: cursor() }), menu: { in: 'convert', group: 0, order: 30 },
      editorAction: { contextMenu: { precondition: '!editorReadonly && (editorLangId == json || editorLangId == yaml)' } },
    },
    { id: 'newSortFormat', label: t('Neues Sortierformat …', 'New Sort Format …'), run: newSortFormat, menu: { in: 'convert', group: 0, order: 40 } },
    { id: 'convert', label: t('JSON ↔ YAML umwandeln', 'Convert JSON ↔ YAML'), enabled: structured, run: textActions.convertActive, menu: { in: 'convert', group: 0, order: 50 } },
    replacing('base64Encode', t('Base64 kodieren', 'Encode Base64'), encodeBase64, 10),
    replacing('base64Decode', t('Base64 dekodieren', 'Decode Base64'), decodeBase64, 20),
    replacing('urlEncode', t('URL kodieren', 'Encode URL'), encodeURIComponent, 30),
    replacing('urlDecode', t('URL dekodieren', 'Decode URL'), decodeUrl, 40),
    {
      id: 'alignColumns', label: t('Spalten ausrichten (CSV, TSV)', 'Align Columns (CSV, TSV)'), run: textActions.toggleColumnsActive,
      enabled: ({ language }) => language === 'csv' || language === 'tsv', pressed: ({ document }) => document?.columns !== undefined,
      menu: { in: 'view', group: 1, order: 15 },
    },
    {
      id: 'jwtDecode', label: t('JWT anzeigen', 'Show JWT'), enabled: ({ document }) => document !== undefined,
      run: textActions.showJwt, menu: { in: 'convert', group: 2, order: 10 },
    },
  ];
}
