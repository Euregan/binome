import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { withoutGitignored } from "../src/ignored.js";
import { createSnapshot, type FileEvent } from "../src/snapshot.js";

let folder: string;
const file = (name: string) => path.join(folder, name);
const changes = (...entries: Array<[string, FileEvent]>) =>
  new Map(entries.map(([name, event]) => [file(name), event]));

beforeEach(() => {
  folder = realpathSync(mkdtempSync(path.join(tmpdir(), "binome-")));
  execFileSync("git", ["init", "-q"], { cwd: folder });
  writeFileSync(file(".gitignore"), ".env\n");
  writeFileSync(file("a.ts"), "one\ntwo\n");
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

// Describing nothing waits for the initial snapshot to be complete
const snapshotNow = async () => {
  const snapshot = createSnapshot(folder);
  await snapshot.describe(new Map());
  return snapshot;
};

test("diffs a file against its content at launch", async () => {
  const snapshot = await snapshotNow();
  writeFileSync(file("a.ts"), "one\n2\n");

  const description = await snapshot.describe(changes(["a.ts", "updated"]));

  assert.match(description!.prompt, /^ one\n-two\n\+2$/m);
});

test("only moves forward once the changes are reviewed", async () => {
  const snapshot = await snapshotNow();
  const updated = changes(["a.ts", "updated"]);

  writeFileSync(file("a.ts"), "one\n2\n");
  await snapshot.describe(updated);
  const retried = await snapshot.describe(updated);
  assert.match(retried!.prompt, /^-two$/m);

  retried!.markReviewed();
  assert.equal(await snapshot.describe(updated), null);
});

test("skips the files that did not actually change", async () => {
  const snapshot = await snapshotNow();
  writeFileSync(file("a.ts"), "one\ntwo\n");

  assert.equal(
    await snapshot.describe(
      changes(["a.ts", "updated"], ["deleted.ts", "created"]),
    ),
    null,
  );
});

test("includes the content of new files", async () => {
  const snapshot = await snapshotNow();
  writeFileSync(file("new.ts"), "hello\n");

  const description = await snapshot.describe(changes(["new.ts", "created"]));

  assert.match(description!.prompt, /^created: .*new\.ts$/m);
  assert.match(description!.prompt, /^\+hello$/m);
});

test("never includes the content of gitignored files", async () => {
  writeFileSync(file(".env"), "SECRET=1\n");
  const snapshot = await snapshotNow();
  writeFileSync(file(".env"), "SECRET=2\n");

  for (const event of ["created", "updated"] as const) {
    const description = await snapshot.describe(changes([".env", event]));
    assert.doesNotMatch(description?.prompt ?? "", /SECRET/);
  }
});

test("gives only the path of large changes", async () => {
  const snapshot = await snapshotNow();
  writeFileSync(file("a.ts"), "a long line\n".repeat(5_000));

  const description = await snapshot.describe(changes(["a.ts", "updated"]));

  assert.match(description!.prompt, /a\.ts \(no diff available, read the file\)/);
  assert.doesNotMatch(description!.prompt, /a long line/);
});

test("drops the events of gitignored files", async () => {
  const events = [{ path: file("a.ts") }, { path: file(".env") }];

  assert.deepEqual(await withoutGitignored(folder, events), [events[0]]);
});

test("keeps every event outside of a git repository", async () => {
  rmSync(file(".git"), { recursive: true });
  const events = [{ path: file("a.ts") }, { path: file(".env") }];

  assert.deepEqual(await withoutGitignored(folder, events), events);
});
