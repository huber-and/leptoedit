import type { DocumentTab } from '../core/tabs';
import { isLogRef } from '../kube/kube-text';
import type { FilteredView, FilterInput } from './log-view';
import type { LogPosition } from './pod-log';

/** What the logs keep in a text tab. */
declare module '../core/tabs' {
  interface DocumentParts {
    /** How far the log of a pod has been read. */
    position?: LogPosition;
    /** Old lines of a long log were dropped. */
    trimmed?: boolean;
    /** Runs only while the tab is active. */
    follower?: { stop(): void };
    /** Switched on for a file that is not a log. For logs the setting decides. */
    followed?: boolean;
    /** Whether the traces were folded when the tab was last shown. The setting may have changed since. */
    tracesFolded?: boolean;
    /** A log that was left at its end shows the newest lines when it comes back. */
    leftAtEnd?: boolean;
    filter?: { input: FilterInput };
    /** Shown instead of the text. */
    lens?: {
      readonly view: FilteredView;
      /** A filter hides lines. Otherwise it only shows them in a readable form. */
      readonly filtered: boolean;
      /** The last line may still be incomplete. */
      readonly growing: boolean;
      /** How structured lines are shown, if they are. */
      readonly format: string | undefined;
    };
  }
}

/** A file, the running container of a pod, or a deployment. */
export function canFollow(tab: DocumentTab): boolean {
  if (isLogRef(tab.origin)) return tab.origin.kind === 'Deployment' || !tab.origin.previous;
  return tab.path !== undefined && tab.stamp !== undefined;
}

export function isLog(tab: DocumentTab): boolean {
  return tab.model.getLanguageId() === 'log';
}
