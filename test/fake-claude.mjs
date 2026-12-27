// Stands in for the `claude` executable: logs the prompts it gets, and answers them.
// It fails for as long as `$FAKE_CLAUDE_FOLDER/fail` exists.
import { appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

// Longer than the debounce, for changes to come in during a review
const REPLY_DELAY_MS = 900;

const folder = process.env.FAKE_CLAUDE_FOLDER;
const resumed = process.argv.some((arg) => arg.startsWith("--resume"));

const log = (entry) =>
  appendFileSync(path.join(folder, "log"), `${JSON.stringify(entry)}\n`);
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const answer = (prompt) => {
  if (existsSync(path.join(folder, "fail"))) {
    // How the real one reports usage limits
    return send({
      type: "result",
      subtype: "success",
      is_error: true,
      session_id: "session",
      result: "Usage limit reached",
    });
  }

  const text = prompt.includes("QUIET")
    ? "Nothing to say."
    : prompt.startsWith("My reply")
      ? "An answer"
      : "A comment";
  send({
    type: "assistant",
    session_id: "session",
    message: { role: "assistant", content: [{ type: "text", text }] },
  });
  send({
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: "session",
    result: text,
  });
};

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const message = JSON.parse(line);

    if (message.type === "control_request") {
      send({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: message.request_id,
          response: { commands: [], models: [] },
        },
      });
    } else if (message.type === "user") {
      const { content } = message.message;
      const prompt = typeof content === "string" ? content : content[0].text;

      log({ type: "start", prompt, resumed });
      setTimeout(() => {
        log({ type: "end" });
        answer(prompt);
      }, REPLY_DELAY_MS);
    }
  })
  .on("close", () => process.exit());
