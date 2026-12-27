# Binome

Pair programming with Claude, where you are the one writing the code.

Binome watches a folder while you work. Each time you save, Claude reviews what you just changed and comments in your terminal. It never touches your files.

## Getting started

You need [Node.js](https://nodejs.org) 22 or later, and [Claude Code](https://claude.com/claude-code) installed and logged in.

```sh
npm install -g binome
```

Then give it the folder to watch, and what you are about to work on:

```sh
binome . "adding pagination to the search results"
```

The more precise the purpose, the better Claude can tell what is intentional from what is a mistake.

## Using it

- **Save your files** as you usually do. Changes made close together are reviewed together.
- **Reply** by typing at the prompt and pressing Enter, to ask a question or to tell Claude that something is intentional.
- **Quit** with Ctrl+C.

When Claude has nothing to say, nothing is displayed. If a review fails, for example because you reached your usage limit, its changes are kept and sent again on your next save or reply.

## What Claude can access

- **It is read only.** Claude can only read and search files. It cannot edit them or run commands, and your MCP servers are not loaded. It is not limited to the watched folder though, and your Claude Code hooks still run.
- **Your changes are sent to Claude** as diffs, and count towards your Claude usage.
- **`.git`, `node_modules` and gitignored files are left out:** changing them does not trigger a review, and their content is not included in the diffs. Claude could still decide to read them.
- **Outside of a git repository there are no ignore rules**, except for `.git` and `node_modules`. Files such as `.env` are then sent like any other when you change them.

## Configuration

| Environment variable | Purpose                       | Default                    |
| -------------------- | ----------------------------- | -------------------------- |
| `CLAUDE_CODE_PATH`   | Path to the Claude executable | `claude`, from your `PATH` |

## Development

```sh
pnpm install
pnpm dev . "what you are working on"
pnpm test
```

The tests run against a fake `claude`, so they need no account and cost nothing.

Pushing a `v*` tag runs the tests, then publishes to npm.

## License

ISC
