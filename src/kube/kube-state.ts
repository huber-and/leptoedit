import type { DocumentTab } from '../core/tabs';
import type { KubeSource } from './kube-text';

/** What Kubernetes keeps in a text tab. */
declare module '../core/tabs' {
  interface DocumentParts {
    /** Read from a cluster. Locked until the user asks to edit a single entry, and saved only as a file of its own. */
    origin?: KubeSource;
    /** Set while an entry is edited: the text in the cluster that the changes are based on. */
    editing?: { readonly text: string };
  }
}

/** Whether the tab shows something from a cluster that cannot be changed now. */
export const isLocked = (tab: DocumentTab) => tab.origin !== undefined && !tab.editing;
