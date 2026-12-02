import { Box, Text, useInput, usePaste } from 'ink';
import { useRef, useState } from 'react';
import { ErrorLine, Spinner } from './components';

interface Props {
  initialValue: string;
  /** Validation or network error from the last submit. */
  error: string | null;
  /** True while robots.txt is being fetched; input is locked. */
  busy: boolean;
  busyLabel: string;
  onSubmit: (value: string) => void;
  onQuit: () => void;
}

interface Field {
  value: string;
  cursor: number;
}

/** Strip control characters so a pasted URL with stray newlines or tabs stays one line. */
function printable(input: string): string {
  return input.replace(/[\u0000-\u001f\u007f]/g, '');
}

export function UrlInput({ initialValue, error, busy, busyLabel, onSubmit, onQuit }: Props) {
  // The ref is the source of truth so several key events between two renders compose correctly.
  const field = useRef<Field>({ value: initialValue, cursor: initialValue.length });
  const [view, setView] = useState<Field>(field.current);

  const update = (next: Field) => {
    field.current = next;
    setView(next);
  };

  /** Insert typed or pasted text at the cursor. A pasted line ending in a newline submits straight away. */
  const insert = (input: string) => {
    const { value, cursor } = field.current;
    const text = printable(input);
    if (text) {
      update({ value: value.slice(0, cursor) + text + value.slice(cursor), cursor: cursor + text.length });
    }
    if (/[\r\n]/.test(input) && field.current.value.trim()) onSubmit(field.current.value);
  };

  useInput(
    (input, key) => {
      const { value, cursor } = field.current;

      if (key.escape) return onQuit();
      if (key.return) return onSubmit(value);
      if (key.ctrl || key.meta) {
        if (key.ctrl && input === 'u') update({ value: '', cursor: 0 });
        return;
      }
      if (key.leftArrow) return update({ value, cursor: Math.max(0, cursor - 1) });
      if (key.rightArrow) return update({ value, cursor: Math.min(value.length, cursor + 1) });
      if (key.backspace || key.delete) {
        if (cursor === 0) return;
        return update({ value: value.slice(0, cursor - 1) + value.slice(cursor), cursor: cursor - 1 });
      }
      if (key.upArrow || key.downArrow || key.tab || key.pageUp || key.pageDown) return;

      insert(input);
    },
    { isActive: !busy },
  );

  // Bracketed paste: the whole clipboard arrives as one string.
  usePaste(insert, { isActive: !busy });

  const before = view.value.slice(0, view.cursor);
  const at = view.value[view.cursor] ?? ' ';
  const after = view.value.slice(view.cursor + 1);

  return (
    <Box flexDirection="column">
      <Text>Paste or type the address of the site you want to scrape.</Text>
      <Box marginTop={1} borderStyle="round" borderColor={error ? 'red' : busy ? 'gray' : 'cyan'} paddingX={1}>
        <Text color="cyan">URL › </Text>
        {view.value.length === 0 && !busy ? (
          <Text>
            <Text inverse> </Text>
            <Text dimColor>https://example.com</Text>
          </Text>
        ) : (
          <Text>
            {before}
            {busy ? at : <Text inverse>{at}</Text>}
            {after}
          </Text>
        )}
      </Box>
      <Box marginTop={1}>
        {busy ? (
          <Spinner label={busyLabel} />
        ) : error ? (
          <ErrorLine message={error} />
        ) : (
          <Text dimColor>The scheme is optional; https is assumed.</Text>
        )}
      </Box>
    </Box>
  );
}
