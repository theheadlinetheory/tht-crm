// deploy.sh against a throwaway repository and a stand-in for gh: it refuses with uncommitted or unpushed work, never
// moves a branch, and only opens a pull request.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'deploy-'));
const repo = join(dir, 'work'), remote = join(dir, 'remote.git'), log = join(dir, 'gh.log');
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', PATH: `${join(dir, 'bin')}:${process.env.PATH}` };
const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
const put = (f, t) => writeFileSync(join(repo, f), t);
const deploy = (...a) => spawnSync('bash', ['deploy.sh', ...a], { cwd: repo, env, encoding: 'utf8' });
const refs = () => git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads') + execFileSync('git', ['--git-dir', remote, 'for-each-ref'], { env, encoding: 'utf8' });

try {
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/gh'), `#!/bin/sh\necho "$@" >> "${log}"\n[ "$2" = create ] && echo https://example.test/pr/1\nexit 0\n`);
  chmodSync(join(dir, 'bin/gh'), 0o755);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { env });
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { env });
  mkdirSync(join(repo, 'scripts'));
  copyFileSync(fileURLToPath(new URL('../deploy.sh', import.meta.url)), join(repo, 'deploy.sh'));
  put('scripts/verify.mjs', 'process.exit(process.env.VERIFY_FAILS ? 1 : 0)\n');
  git('add', '-A'); git('commit', '-qm', 'one'); git('remote', 'add', 'origin', remote); git('push', '-q', '-u', 'origin', 'main');

  const refused = (why, says) => {
    const before = refs(), status = git('status', '--porcelain');
    const r = deploy('title');
    assert.notEqual(r.status, 0, `${why}: went ahead`);
    assert.match(r.stderr, says, why);
    assert.equal(refs(), before, `${why}: a branch moved`);
    assert.equal(git('status', '--porcelain'), status, `${why}: the files changed`);
    assert.ok(!existsSync(log) || !readFileSync(log, 'utf8').includes('pr create'), `${why}: opened a pull request`);
  };
  refused('on main', /you are on main/);
  git('switch', '-qc', 'change');
  put('a.txt', 'a');
  refused('an untracked file', /uncommitted files/);
  git('add', '-A'); git('commit', '-qm', 'two');
  refused('branch not on GitHub', /not on GitHub yet/);
  git('push', '-q', '-u', 'origin', 'change');
  put('a.txt', 'b');
  refused('an edited file', /uncommitted files/);
  git('commit', '-qam', 'three');
  refused('an unpushed commit', /1 commit\(s\) are not pushed/);
  git('push', '-q');
  git('switch', '-q', 'main'); put('b.txt', 'x'); git('add', '-A'); git('commit', '-qm', 'theirs'); git('push', '-q'); git('switch', '-q', 'change');
  refused('main moved', /main has moved on/);
  git('merge', '-q', '--no-edit', 'origin/main'); git('push', '-q');
  env.VERIFY_FAILS = '1'; refused('a failing check', /a check failed/); delete env.VERIFY_FAILS;

  const before = refs();
  const ok = deploy('title');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Pull request: https:\/\/example\.test\/pr\/1/);
  assert.match(readFileSync(log, 'utf8'), /pr create --base main --head change/);
  assert.equal(refs(), before, 'the release itself moves no branch');
  console.log('✓ deploy.sh: refuses on work it could lose, moves no branch, opens a pull request');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
