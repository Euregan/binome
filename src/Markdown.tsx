import { Text } from "ink";
import { markedTerminal } from "marked-terminal";
import { Marked, type MarkedExtension } from "marked";
import chalk from "chalk";

// marked-terminal prints the raw text of list items, ignoring their inline formatting.
// Returning false falls back to its own renderer.
const inlineFormatting: MarkedExtension = {
  renderer: {
    text(token) {
      return "tokens" in token && token.tokens
        ? this.parser.parseInline(token.tokens)
        : false;
    },
  },
};

const vivid = new Marked().use(markedTerminal(), inlineFormatting);
const dimmed = new Marked().use(
  markedTerminal({
    text: chalk.gray,
    em: chalk.gray,
    strong: chalk.gray,
    codespan: chalk.gray,
    code: chalk.gray,
  }),
  inlineFormatting,
);

type MarkdownProps = {
  children: string;
  dim: boolean;
};

export const Markdown = ({ children, dim }: MarkdownProps) => (
  <Text>{(dim ? dimmed : vivid).parse(children, { async: false }).trim()}</Text>
);
