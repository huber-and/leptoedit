// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { mock } from './start';

test('builds the toolbar and the menus in the usual order', () => {
  const buttons = [...document.querySelectorAll<HTMLElement>('#toolbar > *')].map((node) => node.dataset.command ?? (node.classList.contains('toolbar-space') ? '|' : '-'));
  expect(buttons.join(' ')).toBe(
    'new open openKube save reload - undo redo find - format minify sortKeys - filter readableLog foldTraces follow - compareTabs compareClipboard - hex | settings',
  );
  // Outside macOS; `x` is an entry of the system, here the recent files and About.
  expect(mock.menus.map(({ text, items }) => `${text}: ${items.join(' ')}`)).toEqual([
    'File: new open x - close closeOthers closeAll - save saveAs reload - settings - quit',
    'Edit: undo redo - find replace - format minify',
    'Convert: sortKeys sortKeysBy sortLevel newSortFormat convert - base64Encode base64Decode urlEncode urlDecode - jwtDecode',
    'Log: filter filterFrom filterTo readableLog foldTraces follow',
    'Compare: compareTabs compareClipboard - nextDiff previousDiff - toggleLayout formatBoth',
    'Kubernetes: openKube - editEntry writeEntry - kubeBackups',
    'View: hex - toggleWrap alignColumns zoomIn zoomOut zoomReset - palette',
    'Window: nextTab previousTab',
    'Help: checkUpdates - x',
  ]);
});
