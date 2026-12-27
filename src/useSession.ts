import { CanUseTool, Options, query } from "@anthropic-ai/claude-agent-sdk";
import { useEffect, useRef, useState } from "react";
import { createSnapshot, type FileEvent } from "./snapshot.js";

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

export type Message = { author: "claude" | "user"; text: string };

// Matches the whole comment, so that one merely containing the words is kept
const isNothingToSay = (comment: string) =>
  /^\W*nothing to say\W*$/i.test(comment);

const introduce = (workSubject: string) =>
  [
    `I am going to work on: ${workSubject}`,
    "I will provide you with the changes as I make them, as diffs since your last review",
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
    "I may reply to your comments or ask you questions. Answer briefly, and stick to what I decide in later reviews",
    "Reiterate what we are going to work on",
  ].join(". ");

// Resolves with the session id, and throws however the query fails
const ask = async (
  prompt: string,
  session: string | null,
  onComment: (comment: string) => void,
) => {
  for await (const message of query({
    prompt,
    options: session ? { ...options, resume: session } : options,
  })) {
    // API errors also come as an assistant message, but the result reports them
    if (message.type === "assistant" && !message.error) {
      for (const block of message.message.content) {
        if ("text" in block) {
          onComment(block.text);
        }
      }
    } else if (message.type === "result") {
      if (message.subtype !== "success") {
        throw new Error(message.errors.join(", ") || message.subtype);
      }
      // Usage limits and API errors are flagged as a "success"
      if (message.is_error) {
        throw new Error(message.result);
      }
      return message.session_id;
    }
  }

  throw new Error("Claude stopped before finishing");
};

export const useSession = (folder: string, workSubject: string) => {
  const sessionId = useRef<null | string>(null);
  // Only one query may run at a time
  const busy = useRef(false);
  const pendingChanges = useRef(new Map<string, FileEvent>());
  const pendingReplies = useRef<Array<string>>([]);
  const debounce = useRef<NodeJS.Timeout | undefined>(undefined);

  const [snapshot] = useState(() => createSnapshot(folder));
  const [messages, setMessages] = useState<Array<Message>>([]);
  const [status, setStatus] = useState<string | null>(null);

  const addMessage = (text: string, author: Message["author"] = "claude") =>
    setMessages((messages) => messages.concat({ author, text }));

  const addComment = (comment: string) => {
    if (!isNothingToSay(comment)) {
      addMessage(comment);
    }
  };

  useEffect(() => {
    void run();

    return () => clearTimeout(debounce.current);
  }, []);

  const scheduleRun = () => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void run(), DEBOUNCE_MS);
  };

  // Starts the session if there is none yet, otherwise sends the replies, then the changes
  const run = async () => {
    const session = sessionId.current;

    // When busy, the current run schedules another one once it is done
    if (
      busy.current ||
      (session &&
        pendingReplies.current.length === 0 &&
        pendingChanges.current.size === 0)
    ) {
      return;
    }

    const replying = session !== null && pendingReplies.current.length > 0;

    busy.current = true;
    setStatus(replying ? "Replying…" : session ? "Reviewing…" : "Starting…");

    try {
      if (!session) {
        sessionId.current = await ask(
          introduce(workSubject),
          null,
          addComment,
        );
      } else if (replying) {
        await sendReplies(session);
      } else {
        await reviewChanges(session);
      }
      scheduleRun();
    } catch (error) {
      // Not scheduling a run here, as a lasting failure would retry forever
      const reason = error instanceof Error ? error.message : String(error);
      const failure = replying
        ? "Reply failed"
        : session
          ? "Review failed"
          : "Could not start the session";
      addMessage(
        `**${failure}:** ${reason}\n\nWill retry on your next change or reply`,
      );
    } finally {
      busy.current = false;
      setStatus(null);
    }
  };

  const sendReplies = async (session: string) => {
    const replies = pendingReplies.current;
    pendingReplies.current = [];

    try {
      // Showing even "nothing to say", as a reply deserves an answer
      await ask(`My reply: ${replies.join("\n\n")}`, session, addMessage);
    } catch (error) {
      pendingReplies.current = [...replies, ...pendingReplies.current];
      throw error;
    }
  };

  const reviewChanges = async (session: string) => {
    const changes = pendingChanges.current;
    pendingChanges.current = new Map();

    try {
      const description = await snapshot.describe(changes);
      if (description) {
        await ask(description.prompt, session, addComment);
        description.markReviewed();
      }
    } catch (error) {
      // Newer events win, except that an unreviewed new file is still "created"
      for (const [filepath, event] of changes) {
        if (event === "created" || !pendingChanges.current.has(filepath)) {
          pendingChanges.current.set(filepath, event);
        }
      }
      throw error;
    }
  };

  const onFileEvent = (event: FileEvent) => (filepath: string) => {
    // A new file stays "created" even if it is updated before its review
    if (pendingChanges.current.get(filepath) !== "created") {
      pendingChanges.current.set(filepath, event);
    }
    scheduleRun();
  };

  const reply = (text: string) => {
    addMessage(text, "user");
    pendingReplies.current.push(text);
    void run();
  };

  return {
    messages,
    status,
    addMessage,
    reply,
    onFileUpdated: onFileEvent("updated"),
    onFileCreated: onFileEvent("created"),
  };
};
