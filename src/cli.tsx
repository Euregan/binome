#!/usr/bin/env node

import { accessSync, constants, statSync } from "node:fs";
import { render } from "ink";
import { Binome } from "./Binome.js";

const USAGE = `Usage: binome <folder> <purpose>

Claude reviews your changes to <folder> as you save them.
<purpose> is what you are going to work on.

Example: binome . "adding pagination to the search results"`;

// Not an arrow function, for TypeScript to know that nothing runs after it
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const checkFolder = (folder: string) => {
  if (!statSync(folder, { throwIfNoEntry: false })) {
    fail(`${folder} does not exist`);
  }
  if (!statSync(folder).isDirectory()) {
    fail(`${folder} is not a folder`);
  }
  try {
    accessSync(folder, constants.R_OK | constants.X_OK);
  } catch {
    fail(`${folder} cannot be read, check its permissions`);
  }
};

const [, , folder, ...purpose] = process.argv;

if (folder === "--help" || folder === "-h") {
  console.log(USAGE);
  process.exit(0);
}
if (!folder) {
  fail(`You need to specify a folder to watch\n\n${USAGE}`);
}
if (purpose.length === 0) {
  fail(`You need to specify the purpose of your session\n\n${USAGE}`);
}
checkFolder(folder);

try {
  await render(
    <Binome toWatch={folder} sessionPurpose={purpose.join(" ")} />,
  ).waitUntilExit();
  // Ctrl+C only closes the interface, a running query would keep the process alive
  process.exit(0);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
