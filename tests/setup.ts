// Runs before any test file is loaded. The UI decides on Unicode and colour
// when its theme module is first imported, so pin both here to keep the
// rendered frames identical on every machine and in CI.
delete process.env.NO_COLOR;
delete process.env.WEBIQUETTE_ASCII;
process.env.WT_SESSION = 'test';
if (process.env.TERM === 'linux') process.env.TERM = 'xterm-256color';
