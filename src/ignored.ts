import { execFile } from "node:child_process";
import { promisify } from "node:util";

// Never watched, whether or not the folder is a git repository
export const ALWAYS_IGNORED = [
  "**/.git",
  "**/.git/**",
  "**/node_modules",
  "**/node_modules/**",
];

// Asks git, so that nested, global and just edited ignore rules are all respected
export const withoutGitignored = async <T extends { path: string }>(
  folder: string,
  events: Array<T>,
): Promise<Array<T>> => {
  try {
    const checking = promisify(execFile)(
      "git",
      ["check-ignore", "-z", "--stdin"],
      { cwd: folder, maxBuffer: Infinity },
    );
    // Git may exit before reading everything, which is reported by the promise
    checking.child.stdin?.on("error", () => {});
    checking.child.stdin?.end(events.map(({ path }) => `${path}\0`).join(""));

    const ignored = new Set((await checking).stdout.split("\0"));
    return events.filter(({ path }) => !ignored.has(path));
  } catch {
    // Git fails when no file is ignored, or when this is not a repository
    return events;
  }
};
