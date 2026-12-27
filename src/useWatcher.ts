import watcher, { AsyncSubscription } from "@parcel/watcher";
import { useEffect } from "react";
import { ALWAYS_IGNORED, withoutGitignored } from "./ignored.js";
import { useSession } from "./useSession.js";

export const useWatcher = (folderToWatch: string, sessionPurpose: string) => {
  const { messages, reviewing, onFileUpdated, onFileCreated } =
    useSession(folderToWatch, sessionPurpose);

  useEffect(() => {
    let subscription: AsyncSubscription | null = null;
    let done = false;

    watcher
      .subscribe(
        folderToWatch,
        async (_error, events) => {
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
        },
        { ignore: ALWAYS_IGNORED },
      )
      .then((sub) => {
        if (done) {
          sub.unsubscribe();
        } else {
          subscription = sub;
        }
      });

    return () => {
      done = true;
      if (subscription) {
        subscription.unsubscribe();
      }
    };
  }, []);

  return { messages, reviewing };
};
