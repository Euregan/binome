import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import { useState } from "react";

type ReplyInputProps = {
  onReply: (reply: string) => void;
};

export const ReplyInput = ({ onReply }: ReplyInputProps) => {
  const [reply, setReply] = useState("");

  const onSubmit = () => {
    if (reply.trim() !== "") {
      onReply(reply.trim());
      setReply("");
    }
  };

  return (
    <Box>
      <Text color="cyan">{"> "}</Text>
      <TextInput
        value={reply}
        onChange={setReply}
        onSubmit={onSubmit}
        placeholder="Reply to Claude"
      />
    </Box>
  );
};
