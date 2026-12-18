import { errorText, type App } from '../core/app';
import { t } from '../core/i18n';
import { textChunks } from '../core/monaco-setup';
import { hasUnsavedText, type HexTab } from '../core/tabs';
import type { TextActions } from '../format/text-actions';
import { HexDocument } from '../hex/hex-document';
import { askEncodingUse } from '../ui/dialogs';
import type { Reloading } from './reloading';
import type { Saving } from './saving';
import { decodeText, encodeText, ENCODINGS, type Encoding } from './text-codec';

/** Switching between text and bytes, and changing the encoding. */
export function createConversions(app: App, { textActions, saving, reloading }: { textActions: TextActions; saving: Saving; reloading: Reloading }) {
  const { statusBar, tabs } = app;
  const { contentBytes } = saving;
  const { reloadTab } = reloading;

  /** Switches the active tab between text and bytes. */
  function toggleHex(): void {
    const tab = tabs.active;
    if (tab.kind === 'document' && tab.editing) return statusBar.info(t('Einträge aus dem Cluster lassen sich nur als Text bearbeiten.', 'Entries from the cluster can only be edited as text.'));
    if (tab.kind === 'document' && !textActions.editableDocument()) return;
    if (tab.kind === 'document') return tabs.convertToHex(tab, new HexDocument(contentBytes(tab)));
    showAsText(tab, tab.chosenEncoding);
  }

  function showAsText(tab: HexTab, wanted: Encoding | undefined): void {
    try {
      const { text, encoding, mixedEol } = decodeText(tab.document.bytes, wanted);
      tabs.convertToText(tab, text, encoding);
      if (mixedEol) statusBar.info(t('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.', 'Mixed line endings will be unified on save.'));
    } catch (error) {
      statusBar.error(t(`Keine Textansicht möglich. ${errorText(error)}`, `No text view possible. ${errorText(error)}`));
    }
  }

  async function changeEncoding(encoding: Encoding): Promise<void> {
    const tab = tabs.active;
    if (tab.kind === 'hex') {
      tab.chosenEncoding = encoding;
      return showAsText(tab, encoding);
    }
    if (tab.origin) return statusBar.info(t('Die Kodierung von Objekten aus dem Cluster steht fest.', 'The encoding of objects from the cluster is fixed.'));
    if (tab.follower) return statusBar.info(t('Bitte zuerst das Mitlesen beenden.', 'Please stop following first.'));
    const use = tab.path ? await askEncodingUse(tab.title, ENCODINGS[encoding].label, hasUnsavedText(tab)) : 'convert';
    if (use === 'cancel' || !tabs.all.includes(tab)) return;
    if (use === 'reread') await reloadTab(tab, encoding);
    else {
      // Fails right here, and not only on saving, when the encoding lacks a character.
      encodeText(textChunks(tab.model), encoding);
      tab.encoding = encoding;
      tabs.render();
    }
    tab.chosenEncoding = tab.encoding;
  }

  return { toggleHex, showAsText, changeEncoding };
}
