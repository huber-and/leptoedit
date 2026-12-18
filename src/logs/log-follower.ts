import { errorText } from '../core/app';
import type { Kube, KubeLogRef } from '../kube/kube';
import type { LogPosition } from './pod-log';

const BATCH_MS = 150;
/** Gives lines of several pods the time to arrive, so that they can be put in order. */
const GROUP_BATCH_MS = 500;
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;
const WATCH_MS = 10_000;

/** Reports new lines of a container or of all pods of a deployment. Goes on after a restart, a lost connection or a rollout. */
export class LogFollower {
  private stopped = false;
  private retryTimer = 0;
  private watchTimer = 0;
  private batchTimer = 0;
  /** As kubectl sent it, with the times. */
  private batch = '';
  private note = '';
  private retryMs = FIRST_RETRY_MS;
  private reader;
  private end: (() => void) | undefined;

  constructor(
    private readonly kube: Kube,
    private readonly ref: KubeLogRef,
    position: LogPosition | undefined,
    private readonly handlers: {
      onText: (text: string, position: LogPosition | undefined) => void;
      /** The connection is gone, and a new one will be tried. */
      onInterrupted: (problem: string) => void;
      /** There is no point in trying again. */
      onError: (error: unknown) => void;
    },
  ) {
    this.reader = kube.logReader(ref, position);
    void this.connect();
  }

  stop(): void {
    this.flush();
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.watchTimer);
    this.end?.();
  }

  private async connect(): Promise<void> {
    if (this.ref.kind === 'Deployment') {
      // kubectl only follows the containers that run when it starts. Asked before, so that none is missed in between.
      const running = await this.running();
      if (this.stopped) return;
      this.watch(running);
    }
    const { position } = this.reader;
    // What was sent but not shown before comes again.
    this.reader = this.kube.logReader(this.ref, position);
    let current = true;
    const unfollow = this.kube.followLog(this.ref, position, {
      onText: (text) => {
        if (!current) return;
        this.batch += text;
        // A busy log sends many small pieces, and each one would be drawn.
        this.batchTimer ||= window.setTimeout(() => this.flush(), this.ref.kind === 'Deployment' ? GROUP_BATCH_MS : BATCH_MS);
      },
      onEnd: (problem) => {
        if (current) this.ended(problem);
      },
      onFailed: (error) => {
        if (!current) return;
        this.stop();
        this.handlers.onError(errorText(error));
      },
    });
    this.end = () => {
      current = false;
      this.end = undefined;
      unfollow();
    };
  }

  private ended(problem: string | null): void {
    this.flush();
    this.end?.();
    window.clearTimeout(this.watchTimer);
    if (problem && /\((NotFound|Forbidden|Unauthorized)\)/.test(problem)) return this.handlers.onError(problem);
    if (problem) this.handlers.onInterrupted(problem);
    this.retryTimer = window.setTimeout(() => void this.connect(), this.retryMs);
    this.retryMs = Math.min(LAST_RETRY_MS, this.retryMs * 2);
  }

  /** Connects again when pods or containers have come, gone or started anew. */
  private watch(before: string | undefined): void {
    window.clearTimeout(this.watchTimer);
    this.watchTimer = window.setTimeout(() => {
      void this.running().then((now) => {
        if (this.stopped || !this.end) return;
        if (now === undefined || now === before) return this.watch(before);
        this.flush();
        this.end();
        void this.connect();
      });
    }, WATCH_MS);
  }

  /** Undefined when the cluster does not answer. The log itself tells more about that. */
  private async running(): Promise<string | undefined> {
    if (this.ref.kind !== 'Deployment') return undefined;
    const { context, namespace, selector } = this.ref;
    const pods = await this.kube.pods(context, namespace, selector).catch(() => undefined);
    return pods && JSON.stringify(pods.map(({ name, containers }) => [name, containers.map(({ name: container, started }) => [container, started])]));
  }

  private flush(): void {
    window.clearTimeout(this.batchTimer);
    this.batchTimer = 0;
    const sent = this.batch;
    this.batch = '';
    if (!sent || this.stopped) return;
    const before = this.reader.timed;
    const text = this.reader.read(sent);
    if (!text) return;
    if (this.reader.timed > before) this.retryMs = FIRST_RETRY_MS;
    // Lines without a time are notes of the cluster, which every attempt would repeat.
    else if (text === this.note) return;
    else this.note = text;
    this.handlers.onText(text, this.reader.position);
  }
}
