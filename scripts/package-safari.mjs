import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestProblems, packagerInvocation } from './safari-packager-args.ts';

function fail(message) {
  console.error(message);
  process.exit(1);
}

function findTool(name) {
  try {
    return (
      execFileSync('xcrun', ['--find', name], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

if (process.platform !== 'darwin') fail('Safari packaging requires macOS and Xcode.');

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = realpathSync(join(repo, '.output'));
const extensionDir = join(output, 'safari-mv3');
const projectLocation = join(output, 'safari-macos');

const problems = manifestProblems(
  JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8')),
);
if (problems.length > 0) fail(`Safari manifest check failed: ${problems.join(', ')}`);

const existing = lstatSync(projectLocation, { throwIfNoEntry: false });
if (existing?.isSymbolicLink()) fail(`Refusing --force: ${projectLocation} is a symlink.`);

const binary =
  findTool('safari-web-extension-packager') ?? findTool('safari-web-extension-converter');
if (binary === null) {
  fail(
    'Neither safari-web-extension-packager nor safari-web-extension-converter was found. Run `xcode-select -p`; it must point at Xcode.app, not CommandLineTools.',
  );
}

const invocation = packagerInvocation(binary, output, extensionDir, projectLocation);
const child = spawn(invocation.binary, invocation.args, { stdio: 'inherit' });
child.on('error', (error) => fail(`Could not start the packager: ${error.message}`));
child.on('exit', (code, signal) => {
  if (code === 0) {
    console.warn(`Xcode project written under ${projectLocation}.`);
    return;
  }
  fail(`Packager exited with ${signal ?? String(code)}.`);
});
