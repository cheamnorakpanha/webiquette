import { Box, Text } from 'ink';
import type { ReactNode } from 'react';
import { useSpinnerFrame } from './hooks';
import { Clickable, useMouseEnabled } from './mouse';
import { borderStyle, colorEnabled, symbol, theme } from './theme';

// ---------------------------------------------------------------- text

/** A line the user entered. */
export function UserLine({ text }: { text: string }) {
  return (
    <Text wrap="truncate-end">
      <Text color={theme.muted}>{'> '}</Text>
      <Text backgroundColor={theme.surface}>{` ${text} `}</Text>
    </Text>
  );
}

// ---------------------------------------------------------------- Panel

interface PanelProps {
  title: string;
  /** Colour of the title. Defaults to the accent. */
  tint?: string;
  /** Short text after the title, e.g. a count or a badge. */
  meta?: ReactNode;
  /** Draw the border in the accent colour: this panel has the keyboard. */
  focused?: boolean;
  /** Take an equal share of a row of panels. */
  share?: boolean;
  /** Welcome-screen spacing: 2 columns either side, no blank rows. */
  roomy?: boolean;
  children: ReactNode;
}

/** A titled, rounded box. Borders rest in the muted colour and light up when focused. */
export function Panel({ title, tint = theme.accent, meta, focused, share, roomy, children }: PanelProps) {
  return (
    <Box
      flexDirection="column"
      borderStyle={borderStyle}
      borderColor={focused ? theme.accent : theme.border}
      paddingX={roomy ? 2 : 1}
      flexGrow={share ? 1 : 0}
      flexShrink={share ? 1 : 0}
      flexBasis={share ? 0 : undefined}
    >
      <Text wrap="truncate-end">
        <Text bold color={tint}>
          {title}
        </Text>
        {meta ? <Text> {meta}</Text> : null}
      </Text>
      {children}
    </Box>
  );
}

// ---------------------------------------------------------------- Chip, Badge, KeyHint

/** A label and its value, in two colours. */
export function Chip({ label, value, tint = theme.primary }: { label: string; value: string | number; tint?: string }) {
  return (
    <Text>
      <Text color={theme.muted}>{label} </Text>
      <Text color={tint} bold>
        {value}
      </Text>
    </Text>
  );
}

/** Chips separated by dots; wraps as whole chips when the row is too narrow. */
export function ChipRow({ chips }: { chips: Array<{ label: string; value: string | number; tint?: string }> }) {
  return (
    <Box flexWrap="wrap">
      {chips.map((chip, i) => (
        <Box key={chip.label} flexShrink={0}>
          <Chip {...chip} />
          {i < chips.length - 1 && <Text color={theme.border}>{` ${symbol.bullet} `}</Text>}
        </Box>
      ))}
    </Box>
  );
}

/** A small filled label. Falls back to brackets when colour is off. */
export function Badge({ text, tint }: { text: string; tint: string | undefined }) {
  if (!colorEnabled) return <Text bold>[{text}]</Text>;
  return (
    <Text backgroundColor={tint} color={theme.onColor} bold>
      {` ${text} `}
    </Text>
  );
}

/** A key, what it does, and optionally the same action for a mouse click. */
export type Hint = [key: string, label: string, onPress?: () => void];

/** One key and what it does. Underlined when it can also be clicked. */
export function KeyHint({ keyName, label, clickable }: { keyName: string; label: string; clickable?: boolean }) {
  return (
    <Text>
      <Text color={theme.muted} bold>
        {keyName}
      </Text>
      <Text> </Text>
      <Text color={clickable ? theme.primary : theme.muted} dimColor={!clickable} underline={clickable}>
        {label}
      </Text>
    </Text>
  );
}

/** A dimmed, wrapping row of key hints. */
export function KeyHints({ hints }: { hints: Hint[] }) {
  const mouse = useMouseEnabled();
  return (
    <Box flexWrap="wrap">
      {hints.map(([key, label, onPress], i) => (
        <Box key={key + label} flexShrink={0}>
          {onPress && mouse ? (
            <Clickable onClick={onPress}>
              <KeyHint keyName={key} label={label} clickable />
            </Clickable>
          ) : (
            <KeyHint keyName={key} label={label} />
          )}
          {i < hints.length - 1 && <Text color={theme.border}>{` ${symbol.bullet} `}</Text>}
        </Box>
      ))}
    </Box>
  );
}

// ---------------------------------------------------------------- other building blocks

/** A big number with a caption, for dashboards. */
export function Tile({ label, value, tint }: { label: string; value: string | number; tint?: string }) {
  return (
    <Box
      flexDirection="column"
      borderStyle={borderStyle}
      borderColor={theme.border}
      paddingX={1}
      flexGrow={1}
      flexShrink={1}
      flexBasis={0}
    >
      <Text bold color={tint} wrap="truncate-end">
        {value}
      </Text>
      <Text color={theme.muted} wrap="truncate-end">
        {label}
      </Text>
    </Box>
  );
}

/** A label/value pair on one line. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Text wrap="truncate-end">
      <Text color={theme.muted}>{label.padEnd(12)}</Text>
      {children}
    </Text>
  );
}

const VERB_MS = 2600;

interface WorkingProps {
  /** Phrases to cycle through while the work runs. */
  verbs: string[];
  /** Fixed text instead of the rotating verbs. */
  label?: string;
  /** When the work started (ms since epoch). */
  since: number;
  /** How to interrupt, e.g. "esc to cancel". */
  hint: string;
  tint?: string;
}

/** The "busy" line: spinner, what is happening, and how to stop it. Ticks on its own. */
export function Working({ verbs, label, since, hint, tint = theme.primary }: WorkingProps) {
  const frame = useSpinnerFrame();
  const verb = label ?? `${verbs[Math.floor((Date.now() - since) / VERB_MS) % verbs.length] ?? 'Working'}${symbol.ellipsis}`;
  return (
    <Text wrap="truncate-end">
      <Text color={tint}>{frame} </Text>
      <Text color={tint} bold>
        {verb}
      </Text>
      <Text color={theme.muted}> ({hint})</Text>
    </Text>
  );
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <Text>
      <Text color={theme.danger}>{symbol.cross} </Text>
      <Text color={theme.danger}>{message}</Text>
    </Text>
  );
}

/** Read-only, locked list of disallowed patterns. Shown on the report and the selector. */
export function DisallowedPanel({ patterns, maxRows, share = true }: { patterns: string[]; maxRows: number; share?: boolean }) {
  const shown = patterns.slice(0, maxRows);
  return (
    <Panel title={`Disallowed (${patterns.length})`} tint={theme.danger} share={share} meta={<Badge text="COMING SOON" tint={theme.warning} />}>
      {patterns.length === 0 ? (
        <Text color={theme.muted}>Nothing is disallowed.</Text>
      ) : (
        shown.map((pattern) => (
          <Text key={pattern} wrap="truncate-end">
            <Text color={theme.danger}>{symbol.lock} </Text>
            <Text color={theme.danger} dimColor>
              {pattern}
            </Text>
          </Text>
        ))
      )}
      {patterns.length > shown.length && (
        <Text color={theme.muted}>
          {symbol.ellipsis} {patterns.length - shown.length} more
        </Text>
      )}
    </Panel>
  );
}
