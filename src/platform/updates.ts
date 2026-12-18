import { getVersion } from '@tauri-apps/api/app';
import { call } from './backend';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { confirmUpdate } from '../ui/dialogs';
import { t } from '../core/i18n';
import type { StatusBar } from '../ui/statusbar';

/** Looks for a new version and offers it in the status bar. Nothing is downloaded before the user agrees. */
export class Updates {
  private update: Update | undefined;
  private downloaded = false;
  private busy = false;

  constructor(
    private readonly statusBar: StatusBar,
    /** Asks about unsaved text. The restart closes all tabs. */
    private readonly mayRestart: () => Promise<boolean>,
  ) {}

  /** Returns whether there is a new version. */
  async check(): Promise<boolean> {
    // A new answer would throw away what has been downloaded.
    if (this.busy || this.downloaded) return true;
    this.update = (await check()) ?? undefined;
    this.showOffer();
    return this.update !== undefined;
  }

  /** Asks right away while `nothingOpen` holds; otherwise the status bar offers the new version. */
  async offerAtStart(nothingOpen: () => boolean): Promise<void> {
    // Without a connection there is simply nothing to offer.
    const found = await this.check().catch((error: unknown) => (console.warn('updates', error), false));
    if (found && nothingOpen()) await this.install();
  }

  async checkNow(): Promise<void> {
    this.statusBar.info(t('Suche nach Updates …', 'Checking for updates …'));
    let found: boolean;
    try {
      found = await this.check();
    } catch (error) {
      throw new Error(t(`Die Suche nach Updates ist fehlgeschlagen: ${String(error)}`, `Checking for updates failed: ${String(error)}`));
    }
    if (found) return this.install();
    const version = await getVersion();
    this.statusBar.info(t(`NabuEdit ${version} ist aktuell.`, `NabuEdit ${version} is up to date.`));
  }

  async install(): Promise<void> {
    const { update } = this;
    if (!update || this.busy) return;
    this.busy = true;
    try {
      if (!(await confirmUpdate(update.version, update.currentVersion))) return;
      if (!this.downloaded) await this.download(update);
      // Only now, because the user may go on typing during the download.
      if (!(await this.mayRestart())) return;
      this.statusBar.showUpdate(t('Installiere …', 'Installing …'), false);
      // On Windows the app ends here, and the installer starts the new version.
      await update.install();
      await call('restart');
    } catch (error) {
      throw new Error(t(`Das Update ist fehlgeschlagen: ${String(error)}`, `The update failed: ${String(error)}`));
    } finally {
      this.busy = false;
      this.showOffer();
    }
  }

  private async download(update: Update): Promise<void> {
    const show = (progress: string) => this.statusBar.showUpdate(t(`Lade Update … ${progress}`, `Downloading update … ${progress}`), false);
    let total = 0;
    let received = 0;
    show('');
    await update.download((event) => {
      if (event.event === 'Started') total = event.data.contentLength ?? 0;
      if (event.event !== 'Progress') return;
      received += event.data.chunkLength;
      if (total > 0) show(`${Math.floor((received / total) * 100)} %`);
    });
    this.downloaded = true;
  }

  private showOffer(): void {
    this.statusBar.showUpdate(
      this.update && t(`Version ${this.update.version} installieren`, `Install version ${this.update.version}`),
      true,
    );
  }
}
