import path from "node:path";
import watcher, { AsyncSubscription, Event } from "@parcel/watcher";
import { useApp } from "ink";
import { useEffect } from "react";
import { ALWAYS_IGNORED, withoutGitignored } from "./ignored.js";
import { useSession } from "./useSession.js";

// Failing again this soon after a restart means that restarting does not help
const MIN_RESTART_INTERVAL_MS = 10_000;

const describeError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  // What Linux answers when running out of inotify watches
  return message.includes("No space left on device")
    ? `${message}. Too many folders are being watched, try raising fs.inotify.max_user_watches`
    : message;
};

export const useWatcher = (folderToWatch: string, sessionPurpose: string) => {
  const { messages, status, addMessage, reply, onFileUpdated, onFileCreated } =
    useSession(folderToWatch, sessionPurpose);
  const { exit } = useApp();

  useEffect(() => {
    const root = path.resolve(folderToWatch);
    let subscription: AsyncSubscription | null = null;
    let done = false;
    let lastRestart = -Infinity;

    const stop = () => {
      done = true;
      // The subscription may already be dead, in which case this fails
      subscription?.unsubscribe().catch(() => {});
      subscription = null;
    };

    // Without a watcher there is nothing left to do
    const giveUp = (reason: string) => {
      if (!done) {
        stop();
        exit(new Error(reason));
      }
    };

    const onEvents = async (events: Array<Event>) => {
      // The watcher goes silent afterwards, even if the folder is created again
      if (events.some(({ type, path }) => type === "delete" && path === root)) {
        giveUp(`${folderToWatch} was deleted or moved`);
        return;
      }

      for (const event of await withoutGitignored(folderToWatch, events)) {
        switch (event.type) {
          case "update":
            onFileUpdated(event.path);
            break;
          case "create":
            onFileCreated(event.path);
            break;
        }
      }
    };

    const start = async () => {
      let failed = false;
      const started = await watcher.subscribe(
        folderToWatch,
        (error, events) => {
          if (done || failed) {
            return;
          }
          if (error) {
            failed = true;
            void restart(error);
          } else {
            void onEvents(events);
          }
        },
        { ignore: ALWAYS_IGNORED },
      );

      if (done) {
        await started.unsubscribe();
      } else {
        subscription = started;
      }
    };

    // The watcher may have dropped its subscription along with the error
    const restart = async (error: Error) => {
      const now = Date.now();
      if (now - lastRestart < MIN_RESTART_INTERVAL_MS) {
        giveUp(`Stopped watching ${folderToWatch}: ${describeError(error)}`);
        return;
      }
      lastRestart = now;

      await subscription?.unsubscribe().catch(() => {});
      subscription = null;

      try {
        await start();
        addMessage(
          `**Had to restart the watcher:** ${describeError(error)}\n\nSave your latest changes again if they do not get reviewed`,
        );
      } catch (error) {
        giveUp(`Could not watch ${folderToWatch}: ${describeError(error)}`);
      }
    };

    start().catch((error) =>
      giveUp(`Could not watch ${folderToWatch}: ${describeError(error)}`),
    );

    return stop;
  }, []);

  return { messages, status, reply };
};
