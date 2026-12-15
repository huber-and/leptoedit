import { open, SeekMode, stat } from '@tauri-apps/plugin-fs';
import { ENCODINGS, type Encoding } from './text-codec';

const INTERVAL_MS = 1000;
const CHUNK_SIZE = 1024 * 1024;

/** Reports text that is appended to a file, like `tail -f`. */
export class Follower {
  private timer = 0;
  private stopped = false;
  private readonly decoder: TextDecoder;

  constructor(
    private readonly path: string,
    private offset: number,
    encoding: Encoding,
    private readonly handlers: {
      onText: (text: string, size: number) => void;
      /** The file got shorter, so it was rotated or rewritten. */
      onReset: () => void;
      onError: (error: unknown) => void;
    },
  ) {
    this.decoder = new TextDecoder(ENCODINGS[encoding].decoder, { ignoreBOM: true });
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = window.setTimeout(() => void this.poll(), INTERVAL_MS);
  }

  private async poll(): Promise<void> {
    try {
      const { size } = await stat(this.path);
      if (this.stopped) return;
      if (size < this.offset) return this.handlers.onReset();
      if (size > this.offset) await this.readTo(size);
      this.schedule();
    } catch (error) {
      if (!this.stopped) this.handlers.onError(error);
    }
  }

  private async readTo(size: number): Promise<void> {
    const file = await open(this.path, { read: true });
    try {
      await file.seek(this.offset, SeekMode.Start);
      while (this.offset < size && !this.stopped) {
        const buffer = new Uint8Array(Math.min(CHUNK_SIZE, size - this.offset));
        const count = await file.read(buffer);
        if (!count || this.stopped) break;
        this.offset += count;
        // A character split between two reads stays in the decoder until it is complete.
        this.handlers.onText(this.decoder.decode(buffer.subarray(0, count), { stream: true }), this.offset);
      }
    } finally {
      await file.close();
    }
  }
}
