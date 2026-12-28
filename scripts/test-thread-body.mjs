// Smartlead's message history carries the text in email_body: the thread viewer must read it, as plain text.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../js/threads.js', import.meta.url), 'utf8');
assert.match(src, /const body=[^;]*stripHtml\(msg\.email_body\)/);
assert.match(src, /import \{[^}]*\bstripHtml\b[^}]*\} from '\.\/utils\.js/);
assert.match(src, /\$\{esc\(body\)\}/, 'the text is still escaped');
console.log('thread body ok');
