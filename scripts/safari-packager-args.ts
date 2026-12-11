import { join } from 'node:path';
import { OPTIONAL_HOST_PERMISSIONS } from '../src/capture/provider-hosts.ts';

export const APP_NAME = 'Total Recall';
// Non-shipping smoke-test id. The packager derives the app id from APP_NAME; a different prefix breaks the embedded .Extension id.
export const BUNDLE_IDENTIFIER = 'dev.totalrecall.Total-Recall';

export interface PackagerInvocation {
  binary: string;
  args: string[];
}

export function packagerInvocation(
  binary: string,
  realOutputDir: string,
  extensionDir: string,
  projectLocation: string,
): PackagerInvocation {
  const expectedProject = join(realOutputDir, 'safari-macos');
  const expectedExtension = join(realOutputDir, 'safari-mv3');
  if (projectLocation !== expectedProject) {
    throw new Error(`Refusing --force: project location must be ${expectedProject}.`);
  }
  if (extensionDir !== expectedExtension) {
    throw new Error(`Extension directory must be ${expectedExtension}.`);
  }
  return {
    binary,
    args: [
      '--app-name',
      APP_NAME,
      '--bundle-identifier',
      BUNDLE_IDENTIFIER,
      '--swift',
      '--macos-only',
      '--copy-resources',
      '--no-open',
      '--no-prompt',
      '--force',
      '--project-location',
      projectLocation,
      extensionDir,
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameList(value: unknown, expected: readonly string[]): boolean {
  if (!Array.isArray(value) || value.length !== expected.length) return false;
  return expected.every((item, index) => value[index] === item);
}

export function manifestProblems(manifest: unknown): string[] {
  if (!isRecord(manifest)) return ['manifest'];
  const problems: string[] = [];
  if (manifest.manifest_version !== 3) problems.push('manifest_version');
  if (!sameList(manifest.permissions, ['activeTab'])) problems.push('permissions');
  if (!sameList(manifest.optional_permissions, ['scripting']))
    problems.push('optional_permissions');
  if ('host_permissions' in manifest) problems.push('host_permissions');
  if ('content_scripts' in manifest) problems.push('content_scripts');
  if (!sameList(manifest.optional_host_permissions, OPTIONAL_HOST_PERMISSIONS)) {
    problems.push('optional_host_permissions');
  }
  const background = manifest.background;
  if (
    !isRecord(background) ||
    typeof background.service_worker !== 'string' ||
    background.service_worker === ''
  ) {
    problems.push('background.service_worker');
  }
  return problems;
}
