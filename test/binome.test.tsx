import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { render } from "ink";

// Read when the module loads, hence the dynamic import
process.env["CLAUDE_CODE_PATH"] = fileURLToPath(
  new URL("./fake-claude.mjs", import.meta.url),
);
const { Binome } = await import("../src/Binome.js");

type LogEntry =
  | { type: "start"; prompt: string; resumed: boolean }
  | { type: "end" };

let root: string;
let watched: string;
let output: string;
let stdin: PassThrough;
let app: ReturnType<typeof render>;

const log = () =>
  existsSync(path.join(root, "log"))
    ? readFileSync(path.join(root, "log"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as LogEntry)
    : [];
const prompts = () =>
  log().flatMap((entry) => (entry.type === "start" ? [entry.prompt] : []));
const write = (name: string, content: string) =>
  writeFileSync(path.join(watched, name), content);

const waitFor = async (description: string, condition: () => boolean) => {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    await sleep(20);
  }
};
// Matches only what is displayed from now on
const waitForOutput = (text: string) => {
  const from = output.length;
  return waitFor(`"${text}"`, () => output.slice(from).includes(text));
};
// Longer than the debounce, to make sure that nothing else gets sent
const settle = () => sleep(1_200);

const reply = async (text: string) => {
  stdin.write(text);
  await sleep(50);
  stdin.write("\r");
};

const start = () => {
  stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  });
  const stdout = Object.assign(new PassThrough(), {
    isTTY: true,
    columns: 200,
    rows: 50,
  });
  stdout.on("data", (data) => {
    output += stripVTControlCharacters(String(data));
  });

  app = render(<Binome toWatch={watched} sessionPurpose="testing" />, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    interactive: true,
    patchConsole: false,
  });
  app.waitUntilExit().catch(() => {});
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "binome-")));
  watched = path.join(root, "watched");
  output = "";
  mkdirSync(watched);
  process.env["FAKE_CLAUDE_FOLDER"] = root;
});

afterEach(async () => {
  app?.unmount();
  await settle();
  rmSync(root, { recursive: true, force: true });
});

test("reviews the changes together, one query at a time", async () => {
  start();
  await waitForOutput("A comment");

  write("a.ts", "a\n");
  write("b.ts", "b\n");
  await waitFor("the first review", () => prompts().length === 2);
  write("c.ts", "c\n");
  await waitFor("the second review", () => prompts().length === 3);
  await settle();

  const [introduction, first, second, ...others] = prompts();
  assert.match(introduction!, /I am going to work on: testing/);
  assert.match(first!, /a\.ts/);
  assert.match(first!, /b\.ts/);
  assert.match(second!, /c\.ts/);
  assert.deepEqual(others, []);
  assert.deepEqual(
    log().map(({ type }) => type),
    ["start", "end", "start", "end", "start", "end"],
  );
  assert.deepEqual(
    log().flatMap((entry) => (entry.type === "start" ? [entry.resumed] : [])),
    [false, true, true],
  );
});

test("hides reviews with nothing to say", async () => {
  start();
  await waitForOutput("A comment");

  write("a.ts", "QUIET\n");
  await waitForOutput("Reviewing…");
  await settle();

  assert.doesNotMatch(output, /nothing to say/i);
});

test("keeps the changes of a failed review for the next one", async () => {
  start();
  await waitForOutput("A comment");

  writeFileSync(path.join(root, "fail"), "");
  write("a.ts", "a\n");
  await waitForOutput("Review failed: Usage limit reached");
  await settle();
  assert.equal(prompts().length, 2);

  rmSync(path.join(root, "fail"));
  write("b.ts", "b\n");
  await waitForOutput("A comment");

  assert.match(prompts()[2]!, /a\.ts/);
  assert.match(prompts()[2]!, /b\.ts/);
});

test("starts the session again if it failed to", async () => {
  writeFileSync(path.join(root, "fail"), "");
  start();
  await waitForOutput("Could not start the session: Usage limit reached");

  rmSync(path.join(root, "fail"));
  write("a.ts", "a\n");
  await waitFor("the review", () => prompts().length === 3);

  assert.equal(prompts()[1], prompts()[0]);
  assert.match(prompts()[2]!, /a\.ts/);
});

test("sends the replies before the pending changes", async () => {
  start();
  await waitForOutput("A comment");

  write("a.ts", "a\n");
  await waitForOutput("Reviewing…");
  write("b.ts", "b\n");
  await reply("this is intentional");
  await waitForOutput("An answer");
  await waitFor("the second review", () => prompts().length === 4);

  assert.equal(prompts()[2], "My reply: this is intentional");
  assert.match(prompts()[3]!, /b\.ts/);
});

test("stops when the watched folder is deleted", async () => {
  start();
  await waitForOutput("A comment");
  const exited = assert.rejects(app.waitUntilExit(), /was deleted or moved/);

  rmSync(watched, { recursive: true });

  await exited;
});

const cli = (...args: Array<string>) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("../src/cli.tsx", import.meta.url)),
      ...args,
    ],
    { encoding: "utf8" },
  );

test("explains how to use it", () => {
  for (const args of [[], [watched]]) {
    const { status, stderr } = cli(...args);
    assert.equal(status, 1);
    assert.match(stderr, /Usage: binome <folder> <purpose>/);
    assert.doesNotMatch(stderr, /at .*cli/);
  }

  const { status, stdout } = cli("--help");
  assert.equal(status, 0);
  assert.match(stdout, /Usage: binome <folder> <purpose>/);
});

test("refuses folders that do not exist", () => {
  const { status, stderr } = cli(path.join(root, "missing"), "testing");

  assert.equal(status, 1);
  assert.match(stderr, /missing does not exist/);
  assert.deepEqual(log(), []);
});
