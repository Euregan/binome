import { Box, Static, Text, useStdin } from "ink";
import { Markdown } from "./Markdown.js";
import { ReplyInput } from "./ReplyInput.js";
import type { Message } from "./useSession.js";
import { useWatcher } from "./useWatcher.js";

type BinomeProps = {
  toWatch: string;
  sessionPurpose: string;
};

const MessageView = ({ message, dim }: { message: Message; dim: boolean }) =>
  message.author === "user" ? (
    <Text color="cyan" dimColor={dim}>{`> ${message.text}`}</Text>
  ) : (
    <Markdown dim={dim}>{message.text}</Markdown>
  );

export const Binome = ({ toWatch, sessionPurpose }: BinomeProps) => {
  const { messages, status, reply } = useWatcher(toWatch, sessionPurpose);
  const { isRawModeSupported } = useStdin();

  const latestComment = Math.max(
    0,
    messages.findLastIndex(({ author }) => author === "claude"),
  );

  return (
    <>
      {/* Written once and for all, so that typing does not redraw the history */}
      <Static items={[null, ...messages.slice(0, latestComment)]}>
        {(message, index) => (
          <Box key={index} marginBottom={1}>
            {message ? (
              <MessageView message={message} dim />
            ) : (
              <Text>Watching {toWatch}</Text>
            )}
          </Box>
        )}
      </Static>
      <Box flexDirection="column" gap={1} marginBottom={1}>
        {messages.slice(latestComment).map((message, index) => (
          <MessageView
            key={latestComment + index}
            message={message}
            dim={false}
          />
        ))}
        {status && <Text dimColor>{status}</Text>}
        {isRawModeSupported && <ReplyInput onReply={reply} />}
      </Box>
    </>
  );
};
