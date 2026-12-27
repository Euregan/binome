#!/usr/bin/env node

import { accessSync, constants, statSync } from "node:fs";
import { render } from "ink";
import { Binome } from "./Binome.js";

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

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

if (!folder) {
  throw "You need to specify a folder to watch";
}
if (purpose.length === 0) {
  throw "You need to specify the purpose of your session";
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
