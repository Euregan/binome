import { CanUseTool, Options, query } from "@anthropic-ai/claude-agent-sdk";
import { useEffect, useRef, useState } from "react";

type FileEvent = "updated" | "created";

// How long the files must stay untouched before a review starts
const DEBOUNCE_MS = 500;

// The reviewer must never be able to change anything
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];

const canUseTool: CanUseTool = async (toolName, input) =>
  READ_ONLY_TOOLS.includes(toolName)
    ? { behavior: "allow", updatedInput: input }
    : { behavior: "deny", message: "Only reading files is allowed" };

const options: Options = {
  pathToClaudeCodeExecutable: process.env["CLAUDE_CODE_PATH"] ?? "claude",
  // Removes every other built-in tool, even those allowed by the user's settings
  tools: READ_ONLY_TOOLS,
  // Ignores the user's MCP servers, as their tools could have side effects
  strictMcpConfig: true,
  canUseTool,
};

// Matches the whole comment, so that one merely containing the words is kept
const isNothingToSay = (comment: string) =>
  /^\W*nothing to say\W*$/i.test(comment);

const describeChanges = (changes: Map<string, FileEvent>) =>
  changes.size === 1
    ? [...changes].map(
        ([filepath, event]) => `This file just got ${event}: ${filepath}`
      )[0]!
    : [
        "These files just changed, review them together:",
        ...[...changes].map(([filepath, event]) => `- ${event}: ${filepath}`),
      ].join("\n");

export const useSession = (workSubject: string) => {
  const sessionId = useRef<null | string>(null);
  // Only one query may run at a time, starting with the initial one
  const busy = useRef(true);
  const pendingChanges = useRef(new Map<string, FileEvent>());
  const debounce = useRef<NodeJS.Timeout | undefined>(undefined);

  const [messages, setMessages] = useState<Array<string>>([]);
  const [reviewing, setReviewing] = useState(true);

  const addMessage = (message: string) => {
    if (!isNothingToSay(message)) {
      setMessages((messages) => messages.concat(message));
    }
  };

  useEffect(() => {
    void new Promise(async () => {
      for await (const message of query({
        prompt: [
          `I am going to work on: ${workSubject}`,
          "I will provide you with the changes as I make them",
          "Review what I write, and point out anything you think could be improved",
          "Try to infer my intent from the changes, and do not point out things I will most likely work on next",
          "Do not hesitate to visit other files to better grasp the context of my task",
          "You will keep your comments short, concise and to the point",
          "You will not use elaborate sentences to appear eloquent, you will not compliment me",
          'If you have nothing to comment, say "nothing to say"',
          'Only say "nothing to say" when you have no comment at all',
          'Do not say fillers like "Nothing else stands out"',
          "You will not comment on issues covered by a linter, a compiler or automated tests",
          'Do not announce what you will do, like "Let me check ..."',
          "Reiterate what we are going to work on",
        ].join(". "),
        options,
      })) {
        if (message.type === "result") {
          sessionId.current = message.session_id;
        }

        if (message.type === "assistant" && message.message?.content) {
          for (const block of message.message.content) {
            if ("text" in block) {
              addMessage(block.text);
            }
          }
        } else if (message.type === "result" && message.subtype !== "success") {
          addMessage(`Session failed to start: ${message.subtype}`);
        }
      }

      busy.current = false;
      setReviewing(false);
      scheduleReview();
    });

    return () => clearTimeout(debounce.current);
  }, []);

  const scheduleReview = () => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void reviewChanges(), DEBOUNCE_MS);
  };

  const reviewChanges = async () => {
    const session = sessionId.current;

    // When busy, the running query schedules another review once it is done
    if (busy.current || !session || pendingChanges.current.size === 0) {
      return;
    }

    busy.current = true;
    setReviewing(true);
    const changes = pendingChanges.current;
    pendingChanges.current = new Map();

    for await (const message of query({
      prompt: describeChanges(changes),
      options: { ...options, resume: session },
    })) {
      if (message.type === "assistant" && message.message?.content) {
        for (const block of message.message.content) {
          if ("text" in block) {
            addMessage(block.text);
          }
        }
      } else if (message.type === "result" && message.subtype !== "success") {
        addMessage(`Review failed: ${message.subtype}`);
      }
    }

    busy.current = false;
    setReviewing(false);
    scheduleReview();
  };

  const onFileEvent = (event: FileEvent) => (filepath: string) => {
    // A new file stays "created" even if it is updated before its review
    if (pendingChanges.current.get(filepath) !== "created") {
      pendingChanges.current.set(filepath, event);
    }
    scheduleReview();
  };

  return {
    messages,
    reviewing,
    onFileUpdated: onFileEvent("updated"),
    onFileCreated: onFileEvent("created"),
  };
};
