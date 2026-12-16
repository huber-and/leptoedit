import { errorText } from './app';
import type { Kube, PodLogRef } from './kube';
import { PodLogReader, type LogPosition } from './pod-log';

const BATCH_MS = 150;
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/** Reports new lines of a container. Goes on after a restart of the container or a lost connection. */
export class PodFollower {
  private stopped = false;
  private timer = 0;
  private batchTimer = 0;
  private batch = '';
  private note = '';
  private retryMs = FIRST_RETRY_MS;
  private end: (() => void) | undefined;

  constructor(
    private readonly kube: Kube,
    private readonly ref: PodLogRef,
    private position: LogPosition | undefined,
    private readonly handlers: {
      onText: (text: string, position: LogPosition | undefined) => void;
      /** The connection is gone, and a new one will be tried. */
      onInterrupted: (problem: string) => void;
      /** There is no point in trying again. */
      onError: (error: unknown) => void;
    },
  ) {
    this.connect();
  }

  stop(): void {
    this.flush();
    this.stopped = true;
    window.clearTimeout(this.timer);
    this.end?.();
  }

  private connect(): void {
    const reader = new PodLogReader(this.position);
    const finish = (problem: string | null) => {
      this.end?.();
      this.end = undefined;
      this.flush();
      if (this.stopped) return;
      if (problem && /\((NotFound|Forbidden|Unauthorized)\)/.test(problem)) return this.handlers.onError(problem);
      if (problem) this.handlers.onInterrupted(problem);
      this.timer = window.setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(LAST_RETRY_MS, this.retryMs * 2);
    };
    this.end = this.kube.followLog(this.ref, this.position, {
      onText: (text) => {
        if (this.stopped) return;
        const added = reader.read(text);
        if (!added) return;
        const isNew = reader.position?.time !== this.position?.time || reader.position?.count !== this.position?.count;
        this.position = reader.position;
        if (isNew) this.retryMs = FIRST_RETRY_MS;
        // Lines without a time are notes of the cluster, which every attempt would repeat.
        else if (added === this.note) return;
        else this.note = added;
        this.batch += added;
        // A busy log sends many small pieces, and each one would be drawn.
        this.batchTimer ||= window.setTimeout(() => this.flush(), BATCH_MS);
      },
      onEnd: (problem) => finish(problem),
      onFailed: (error) => {
        this.end = undefined;
        if (!this.stopped) this.handlers.onError(errorText(error));
      },
    });
  }

  private flush(): void {
    window.clearTimeout(this.batchTimer);
    this.batchTimer = 0;
    const text = this.batch;
    this.batch = '';
    if (text && !this.stopped) this.handlers.onText(text, this.position);
  }
}
