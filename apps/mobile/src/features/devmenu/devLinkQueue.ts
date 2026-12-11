import { Linking } from 'react-native';

/**
 * pocketly://dev/... links (ADR-0008) wait here until the app behind the lock can act on them,
 * the way a real deep link would.
 *
 * - Listening starts with the app, before the lock screen. The app behind the lock (MainApp)
 *   mounts only after the first unlock, and on iOS a cold-start link can arrive as a `url` event
 *   before then: with the listener in MainApp it was dropped (M5 Phase 2).
 * - A link waits while the app is locked or covered, then fires once, in order, when MainApp
 *   attaches its handler (after unlock). While attached, links fire at once.
 * - On a cold start the same link can come twice: as getInitialURL's result and as the first
 *   `url` event. Only that pair is deduped: opening the same link again later fires again
 *   (e.g. "incoming transfer" twice on purpose).
 * - MainApp unmounting (logout, "Forgot PIN", reset onboarding) clears what's waiting, so a link
 *   opened behind the lock never fires into the next onboarding.
 *
 * Developer tools only (DEV_TOOLS_ENABLED), and demo bundles only: store bundles leave it out
 * with the menu (@pocketly/dev-tools, ADR-0025).
 */
export type DevLinkHandler = (url: string) => void;
export type LinkingSource = Pick<typeof Linking, 'getInitialURL' | 'addEventListener'>;

export function createDevLinkQueue() {
  let pending: string[] = [];
  let handler: DevLinkHandler | null = null;

  const push = (url: string) => {
    if (handler) handler(url);
    else pending.push(url);
  };

  return {
    /** Starts listening. Returns stop, which also drops what's waiting. */
    start(linking: LinkingSource = Linking): () => void {
      let active = true;
      /** getInitialURL's result: undefined until it resolves. */
      let initial: string | null | undefined;
      /** The first `url` event, if it came before getInitialURL resolved. */
      let firstEvent: string | undefined;
      let events = 0;

      const sub = linking.addEventListener('url', ({ url }) => {
        if (++events === 1) {
          if (initial !== undefined && initial === url) return; // already queued from getInitialURL
          firstEvent = url;
        }
        push(url);
      });
      linking.getInitialURL().then(
        (url) => {
          if (!active) return;
          initial = url ?? null;
          if (url && url !== firstEvent) push(url);
        },
        () => {
          initial = null;
        },
      );
      return () => {
        active = false;
        sub.remove();
        pending = [];
      };
    },

    /** MainApp, while unlocked: fires what's waiting, then every new link. Returns detach. */
    attach(next: DevLinkHandler): () => void {
      handler = next;
      const waiting = pending;
      pending = [];
      waiting.forEach(next);
      return () => {
        if (handler === next) handler = null;
      };
    },

    /** Drops what's waiting (MainApp unmounted: logout, "Forgot PIN", reset onboarding). */
    clear(): void {
      pending = [];
    },
  };
}

export const devLinks = createDevLinkQueue();
