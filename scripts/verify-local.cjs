// Run project checks locally; dependencies must already be installed.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const checks = [
  ['backend isolated regressions', process.execPath, ['scripts/test-backend-isolated.cjs']],
  ['local project boundary', process.execPath, ['--test', 'scripts/test-local-project-boundary.mjs']],
  ['frontend regressions', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', 'frontend', 'test']],
];

for (const [label, executable, args] of checks) {
  console.log(`\n=== ${label} ===`);
  const result = process.platform === 'win32' && executable.endsWith('.cmd')
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `${executable} ${args.join(' ')}`], { cwd: root, stdio: 'inherit' })
    : spawnSync(executable, args, { cwd: root, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
