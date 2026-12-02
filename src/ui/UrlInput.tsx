import { Box, Text, useInput, usePaste } from 'ink';
import { useRef, useState } from 'react';
import type { CrawlSettings } from '../config';
import { parseInputUrl } from '../core/url';
import { complete, matchingCommands, suggestion, type CommandInfo } from '../state/commands';
import { Footer } from './AppShell';
import { Panel, type Hint } from './components';
import { windowAround } from './format';
import { useTerminalSize } from './hooks';
import { symbol, theme } from './theme';

interface Props {
  initialValue: string;
  /** Earlier commands, oldest first, for ↑/↓. */
  history: string[];
  /** True while robots.txt is being fetched; input is locked. */
  busy: boolean;
  /** Shown as chips under the box. */
  settings: CrawlSettings;
  /** Receives a URL or a slash command when the user presses Enter. */
  onSubmit: (value: string) => void;
  /** Rows free above the input box; the command menu and the shortcuts never grow past this. */
  overlayRows: number;
  /** Back with an empty line: return to the welcome screen. */
  onBack: () => void;
  onQuit: () => void;
}

interface Field {
  value: string;
  cursor: number;
}

const MENU_ROWS = 5;

const SHORTCUTS: Array<[string, string]> = [
  ['/', 'commands'],
  ['Tab', 'complete'],
  ['↑ ↓', 'history'],
  ['Ctrl+U', 'clear the line'],
  ['Ctrl+B', 'back'],
  ['Ctrl+A / Ctrl+E', 'line start / end'],
  ['Ctrl+C', 'quit'],
  ['?', 'hide this'],
];

/** Strip control characters so a pasted URL with stray newlines or tabs stays one line. */
function printable(input: string): string {
  return input.replace(/[\u0000-\u001f\u007f]/g, '');
}

/** Rows a panel spends on its border and title. */
const PANEL_CHROME = 3;

/** The slash-command picker. Opens upward from the input while a command name is being typed. */
function CommandMenu({ options, selected, maxRows }: { options: CommandInfo[]; selected: number; maxRows: number }) {
  // Never taller than the space above the input, so the footer cannot be pushed down.
  const size = Math.min(MENU_ROWS, maxRows - PANEL_CHROME);
  if (size < 1) return null;
  const { start, end } = windowAround(options.length, selected, size);
  const width = Math.max(...options.map((option) => option.usage.length)) + 3;
  const position = options.length > size ? `${selected + 1} of ${options.length} ${symbol.bullet} ${symbol.up}${symbol.down} to browse` : undefined;
  return (
    <Panel title="Commands" meta={position ? <Text color={theme.muted}>{position}</Text> : undefined}>
      {options.slice(start, end).map((option, i) => {
        const active = start + i === selected;
        return (
          <Text key={option.name} wrap="truncate-end">
            <Text color={active ? theme.accent : undefined} bold={active}>
              {active ? `${symbol.pointer} ` : '  '}
              {option.usage.padEnd(width)}
            </Text>
            <Text color={active ? theme.accent : theme.muted}>{option.description}</Text>
          </Text>
        );
      })}
    </Panel>
  );
}

const SHORTCUT_WIDTH = 36;

/** The keyboard shortcuts. Opens upward from the input when `?` is pressed on an empty line. */
function ShortcutsOverlay({ maxRows, columns }: { maxRows: number; columns: number }) {
  // Laid out by hand, in as many columns as fit, so the height is known and can be capped.
  const perRow = Math.max(1, Math.floor((columns - 4) / SHORTCUT_WIDTH));
  const lines = Math.min(Math.ceil(SHORTCUTS.length / perRow), maxRows - PANEL_CHROME);
  if (lines < 1) return null;
  return (
    <Panel title="Shortcuts">
      {Array.from({ length: lines }, (_, line) => (
        <Box key={line}>
          {SHORTCUTS.slice(line * perRow, (line + 1) * perRow).map(([key, label]) => (
            <Box key={key + label} width={SHORTCUT_WIDTH} flexShrink={1}>
              <Text wrap="truncate-end">
                <Text color={theme.primary}>{key}</Text>
                <Text color={theme.muted}> {label}</Text>
              </Text>
            </Box>
          ))}
        </Box>
      ))}
    </Panel>
  );
}

/** Whether what has been typed so far would be accepted as a URL. Null for commands and empty input. */
function urlValidity(value: string): boolean | null {
  const text = value.trim();
  if (!text || text.startsWith('/')) return null;
  return parseInputUrl(text).ok;
}

/**
 * The footer of the home screen: the prompt where a URL is pasted or a slash
 * command is typed, with the settings chips and key hints under it.
 * Typing `/` opens the command menu and `?` on an empty line opens the
 * shortcuts; both open upward, so the box itself never moves.
 */
export function UrlInput({ initialValue, history, busy, settings, overlayRows, onSubmit, onBack, onQuit }: Props) {
  const { columns } = useTerminalSize();
  // The ref is the source of truth so several key events between two renders compose correctly.
  const field = useRef<Field>({ value: initialValue, cursor: initialValue.length });
  const [view, setView] = useState<Field>(field.current);
  const [picked, setPicked] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);
  // Position in history while browsing with ↑/↓; null means "editing a new line".
  const browsing = useRef<number | null>(null);
  const draft = useRef('');

  const update = (next: Field) => {
    if (next.value !== field.current.value) setPicked(0);
    field.current = next;
    setView(next);
  };
  const replace = (value: string) => update({ value, cursor: value.length });

  const submit = (value = field.current.value) => {
    if (!value.trim()) return;
    browsing.current = null;
    replace('');
    onSubmit(value);
  };

  /** Insert typed or pasted text at the cursor. A pasted line ending in a newline submits straight away. */
  const insert = (input: string) => {
    const { value, cursor } = field.current;
    const text = printable(input);
    if (text) {
      browsing.current = null;
      update({ value: value.slice(0, cursor) + text + value.slice(cursor), cursor: cursor + text.length });
    }
    if (/[\r\n]/.test(input)) submit();
  };

  const browse = (direction: -1 | 1) => {
    if (history.length === 0) return;
    if (browsing.current === null) {
      if (direction === 1) return;
      draft.current = field.current.value;
      browsing.current = history.length - 1;
    } else {
      const next = browsing.current + direction;
      if (next < 0) return;
      if (next >= history.length) {
        browsing.current = null;
        return replace(draft.current);
      }
      browsing.current = next;
    }
    replace(history[browsing.current] ?? '');
  };

  /** Back: close the shortcuts, else clear what is typed, else leave the transcript for the welcome screen. */
  const back = () => {
    if (busy) return;
    if (showShortcuts) return setShowShortcuts(false);
    if (field.current.value) replace('');
    else onBack();
  };

  /** Put the highlighted command on the line; run it straight away if it needs nothing more. */
  const accept = (command: CommandInfo, run: boolean) => {
    if (run && !command.needsArgs) return submit(command.name);
    replace(command.needsArgs || command.args ? `${command.name} ` : command.name);
  };

  useInput(
    (input, key) => {
      const { value, cursor } = field.current;
      // The menu is only open while browsing history is not in progress.
      const options = browsing.current === null ? matchingCommands(value) : [];
      const chosen = options[Math.min(picked, options.length - 1)];

      if (key.escape || (key.ctrl && input === 'b')) return back();
      if (showShortcuts) setShowShortcuts(false);

      if (key.return) return chosen ? accept(chosen, true) : submit();
      if (key.tab) return chosen ? accept(chosen, false) : replace(complete(value).line);
      if (key.upArrow) return chosen ? setPicked((n) => (n - 1 + options.length) % options.length) : browse(-1);
      if (key.downArrow) return chosen ? setPicked((n) => (n + 1) % options.length) : browse(1);
      if (key.ctrl || key.meta) {
        if (key.ctrl && input === 'u') replace('');
        else if (key.ctrl && input === 'a') update({ value, cursor: 0 });
        else if (key.ctrl && input === 'e') update({ value, cursor: value.length });
        return;
      }
      if (key.leftArrow) return update({ value, cursor: Math.max(0, cursor - 1) });
      if (key.rightArrow) return update({ value, cursor: Math.min(value.length, cursor + 1) });
      if (key.backspace || key.delete) {
        if (cursor === 0) return;
        return update({ value: value.slice(0, cursor - 1) + value.slice(cursor), cursor: cursor - 1 });
      }
      if (key.pageUp || key.pageDown) return;
      if (input === '?' && value === '') return setShowShortcuts(!showShortcuts);

      insert(input);
    },
    { isActive: !busy },
  );

  // Bracketed paste: the whole clipboard arrives as one string.
  usePaste(insert, { isActive: !busy });

  const options = busy || browsing.current !== null ? [] : matchingCommands(view.value);
  const selected = Math.min(picked, Math.max(0, options.length - 1));
  const atEnd = view.cursor === view.value.length;
  // Inline suggestion for arguments; command names are covered by the menu.
  const ghost = !busy && atEnd && options.length === 0 ? suggestion(view.value) : '';
  const before = view.value.slice(0, view.cursor);
  const at = view.value[view.cursor] ?? ghost[0] ?? ' ';
  const after = view.value.slice(view.cursor + 1);
  const empty = view.value.length === 0;
  const valid = busy ? null : urlValidity(view.value);

  // Each hint works from the keyboard and, where the terminal reports clicks, with the mouse.
  const hints: Hint[] = [
    ['?', 'shortcuts', () => !busy && setShowShortcuts((shown) => !shown)],
    ['/', 'commands', () => !busy && replace('/')],
    ['Ctrl+B', 'back', back],
    ['Ctrl+C', 'quit', onQuit],
  ];

  const overlay =
    options.length > 0 ? (
      <CommandMenu options={options} selected={selected} maxRows={overlayRows} />
    ) : showShortcuts ? (
      <ShortcutsOverlay maxRows={overlayRows} columns={columns} />
    ) : undefined;

  return (
    <Footer
      focused={!busy}
      overlay={overlay}
      settings={settings}
      hints={hints}
      input={
        <>
          <Box flexShrink={0}>
            <Text color={busy ? theme.muted : theme.primary} bold>
              {`${symbol.pointer} `}
            </Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              {before}
              {/* The only cursor on screen: a block drawn here while the input has the keyboard. */}
              {busy ? at : <Text inverse>{at}</Text>}
              {after}
              {ghost.length > 1 ? <Text color={theme.muted}>{ghost.slice(1)}</Text> : null}
              {empty && !busy ? <Text color={theme.muted}>Paste a URL, or type / for commands</Text> : null}
              {busy ? <Text color={theme.muted}>Reading robots.txt{symbol.ellipsis}</Text> : null}
            </Text>
          </Box>
          {valid !== null && (
            <Box flexShrink={0} marginLeft={1}>
              <Text color={valid ? theme.success : theme.danger} bold>
                {valid ? symbol.check : symbol.cross}
              </Text>
            </Box>
          )}
        </>
      }
    />
  );
}
