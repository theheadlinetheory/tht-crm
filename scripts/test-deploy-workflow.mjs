// The publish workflow must never publish an older commit over a newer one: one run of main at a time, from the
// first check to the publish. Reads .github/workflows/deploy.yml as it is, with no YAML library.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

/** The mappings of a block-style YAML file, by indentation. List items and their contents are skipped. */
function mappings(src) {
  const root = {}, stack = [{ indent: -1, node: root }];
  let listIndent = null;
  for (const line of src.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    if (listIndent !== null && indent > listIndent) continue;
    listIndent = line.trimStart().startsWith('- ') ? indent : null;
    const m = listIndent === null && line.trim().match(/^([\w-]+):(?:\s+(.*))?$/);
    if (!m) continue;
    while (stack.at(-1).indent >= indent) stack.pop();
    const value = (m[2] ?? '').replace(/\s+#.*$/, '');
    stack.at(-1).node[m[1]] = value || {};
    if (!value) stack.push({ indent, node: stack.at(-1).node[m[1]] });
  }
  return root;
}

const workflow = mappings(text);
const queue = workflow.concurrency;
assert.ok(queue?.group, 'the whole workflow needs a concurrency group, not only the publish job');
assert.equal(queue['cancel-in-progress'], 'false', 'a publish that has started is never cut off');
for (const [name, job] of Object.entries(workflow.jobs)) {
  assert.equal(job.concurrency, undefined, `job "${name}" must not queue on its own`);
}

// Work out the group name for a given run. The expression uses only &&, ||, ==, format() and github.*
function groupFor(github) {
  const expr = queue.group.match(/^\$\{\{(.*)\}\}$/)?.[1];
  if (!expr) return queue.group;
  const format = (s, ...args) => s.replace(/\{(\d+)\}/g, (_, i) => args[i]);
  return new Function('github', 'format', `return (${expr});`)(github, format);
}

const push = groupFor({ event_name: 'push', ref: 'refs/heads/main' });
assert.equal(push, 'pages', 'every push to main waits in the one publish queue');
assert.equal(groupFor({ event_name: 'workflow_dispatch', ref: 'refs/heads/main' }), 'pages', 'so does a manual run of main');
// A run that can never publish must not take the one waiting place in that queue from a run that does.
for (const github of [
  { event_name: 'pull_request', ref: 'refs/pull/1/merge' },
  { event_name: 'pull_request', ref: 'refs/pull/2/merge' },
  { event_name: 'workflow_dispatch', ref: 'refs/heads/some-branch' },
]) assert.notEqual(groupFor(github), 'pages', `${github.event_name} on ${github.ref} must queue elsewhere`);
assert.notEqual(groupFor({ event_name: 'pull_request', ref: 'refs/pull/1/merge' }),
  groupFor({ event_name: 'pull_request', ref: 'refs/pull/2/merge' }), 'one pull request never cancels the checks of another');

// An npm outage must not hold up an urgent publish: the lint tooling is kept between runs, keyed on the lockfile.
const cache = text.indexOf('uses: actions/cache@v4');
assert.ok(cache > 0 && cache < text.indexOf('run: node scripts/verify.mjs'), 'the lint tooling is restored before the checks');
assert.match(text, /path: scripts\/lint\/node_modules\n/);
assert.match(text, /key: .*hashFiles\('scripts\/lint\/package-lock\.json'\)/);

console.log('✓ deploy workflow: one queue for main from checks to publish, separate queues elsewhere');
