import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { createTwoFilesPatch } from "diff";

export type FileEvent = "updated" | "created";

// Past these limits, only the path is given and Claude reads the file itself
const MAX_FILE_BYTES = 200_000;
const MAX_SNAPSHOT_BYTES = 100_000_000;
const MAX_DIFFS_LENGTH = 30_000;
const DIFF_TIMEOUT_MS = 1_000;

const walk = async (folder: string): Promise<Array<string>> => {
  const files: Array<string> = [];
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(
    () => [],
  )) {
    if (entry.name === ".git" || entry.name === "node_modules") {
      continue;
    }
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(entryPath)));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }
  return files;
};

// Lists the files whose content can be sent, which excludes the gitignored ones
const listFiles = async (folder: string) => {
  try {
    const { stdout } = await promisify(execFile)(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: folder, maxBuffer: MAX_SNAPSHOT_BYTES },
    );
    return stdout
      .split("\0")
      .filter((file) => file !== "")
      .map((file) => path.join(folder, file));
  } catch {
    // Not a git repository
    return walk(folder);
  }
};

type Content =
  | { type: "text"; text: string }
  | { type: "missing" }
  | { type: "unsupported" };

const readContent = async (filepath: string): Promise<Content> => {
  try {
    const stats = await stat(filepath);
    // Folders have nothing to review, their files get their own events
    if (stats.isDirectory()) {
      return { type: "missing" };
    }
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) {
      return { type: "unsupported" };
    }
    const text = await readFile(filepath, "utf8");
    return text.includes("\0")
      ? { type: "unsupported" }
      : { type: "text", text };
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT"
      ? { type: "missing" }
      : { type: "unsupported" };
  }
};

const takeSnapshot = async (folder: string) => {
  const snapshot = new Map<string, string>();
  let size = 0;
  for (const filepath of await listFiles(folder)) {
    const content = await readContent(filepath);
    if (content.type === "text") {
      size += content.text.length;
      if (size > MAX_SNAPSHOT_BYTES) {
        break;
      }
      snapshot.set(filepath, content.text);
    }
  }
  return snapshot;
};

// Remembers the files as they were last reviewed, starting with their current state
export const createSnapshot = (folder: string) => {
  const root = path.resolve(folder);
  const reviewed = takeSnapshot(root);

  // Describes what changed since the last review, or returns null if nothing did.
  // `markReviewed` must only be called once the review succeeded.
  const describe = async (changes: Map<string, FileEvent>) => {
    const snapshot = await reviewed;
    const hasUnknownFiles = [...changes.keys()].some(
      (filepath) => !snapshot.has(filepath),
    );
    const listed = new Set(hasUnknownFiles ? await listFiles(root) : []);

    const descriptions: Array<string> = [];
    const contents = new Map<string, string>();
    let diffsLength = 0;

    for (const [filepath, event] of changes) {
      const content = await readContent(filepath);
      const before = snapshot.get(filepath);

      if (content.type === "missing") {
        continue;
      }
      if (before === undefined && !listed.has(filepath)) {
        descriptions.push(`${event}: ${filepath} (no diff available)`);
        continue;
      }
      if (content.type === "unsupported") {
        descriptions.push(`${event}: ${filepath} (binary or too large)`);
        continue;
      }
      if (content.text === before) {
        continue;
      }

      contents.set(filepath, content.text);

      const diff =
        before === undefined && event === "updated"
          ? undefined
          : createTwoFilesPatch(
              before === undefined ? "/dev/null" : filepath,
              filepath,
              before ?? "",
              content.text,
              undefined,
              undefined,
              { context: 3, timeout: DIFF_TIMEOUT_MS },
            );
      // Editors may replace a file on save, making a known file look created
      const actualEvent = before === undefined ? event : "updated";

      if (diff && diffsLength + diff.length <= MAX_DIFFS_LENGTH) {
        diffsLength += diff.length;
        descriptions.push(`${actualEvent}: ${filepath}\n${diff}`);
      } else {
        descriptions.push(
          `${actualEvent}: ${filepath} (no diff available, read the file)`,
        );
      }
    }

    if (descriptions.length === 0) {
      return null;
    }

    return {
      prompt: [
        "Here is what changed since your last review. Comment on the changes, not on the code that was already there",
        ...descriptions,
      ].join("\n\n"),
      markReviewed: () => {
        for (const [filepath, text] of contents) {
          snapshot.set(filepath, text);
        }
      },
    };
  };

  return { describe };
};
