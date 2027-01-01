/** The words of the language stand out by their weight, and by nothing else. */
const WORDS = /(\b(?:function|public|view|returns|return|bytes32|uint256|uint64|bool)\b)/;
const Solidity = ({ line }: { line: string }) =>
  line.split(WORDS).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <b key={i} className="font-medium">
        {part}
      </b>
    ),
  );

/** Line by line: what is longer than its place goes on under itself, a little further in, so that nothing is cut off. */
export const CodeBlock = ({ code, solidity }: { code: string; solidity?: boolean }) => (
  <pre translate="no" className="code">
    <code>
      {code.split('\n').map((line, i) => (
        <span key={i}>{solidity ? <Solidity line={line} /> : line}</span>
      ))}
    </code>
  </pre>
);
