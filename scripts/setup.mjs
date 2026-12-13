import { existsSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const engine = 'rev2d_poc/Rev2D';
const url = 'https://github.com/RevStudio/Rev2D.git';
// GitHub source ZIPs do not embed submodule contents. Pin that path too.
const archiveCommit = 'f144581cdf1f12d781379c4df90d262b8c2dfa3d';
const run = (cmd, args) => execFileSync(cmd, args, {cwd: root, stdio: 'inherit'});
const npm = process.env.npm_execpath;
if (!npm || Number(process.versions.node.split('.')[0]) < 24) {
  throw Error('Use Node.js 24 or newer and run npm run setup from the project root.');
}
if (!existsSync(join(root, engine, 'package.json'))) {
  if (existsSync(join(root, '.git'))) {
    run('git', ['submodule', 'update', '--init', '--depth', '1', '--', engine]);
  } else {
    mkdirSync(join(root, engine), {recursive:true});
    if (readdirSync(join(root, engine)).length) throw Error('Incomplete Rev2D folder. Start with a fresh ZIP.');
    run('git', ['-C', engine, 'init', '-q']);
    run('git', ['-C', engine, 'fetch', '--depth=1', url, archiveCommit]);
    run('git', ['-C', engine, 'checkout', '--detach', archiveCommit]);
  }
}
for (const dir of [engine, 'rev2d_poc/ryzachat_demo']) {
  const {name} = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  console.log('Installing locked dependencies for', name);
  run(process.execPath, [npm, 'ci', '--prefix', dir, '--no-audit', '--no-fund']);
}
console.log('Ready. Run npm test or npm run dev.');
