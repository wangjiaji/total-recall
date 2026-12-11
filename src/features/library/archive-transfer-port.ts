import { browser } from 'wxt/browser';
import { readAllArchiveEntities } from '../../db/archive-store.ts';
import { openArchiveDatabase } from '../../db/database.ts';
import {
  restoreArchive,
  restoreZip,
  type RestoreArchiveResult,
  type RestoreZipResult,
} from '../../importers/archive-restore.ts';
import {
  exportMarkdownTranscript,
  type MarkdownExportResult,
} from '../../importers/markdown-export.ts';
import {
  exportArchiveJson,
  previewArchiveImport,
  type ExportArchiveResult,
  type PreviewArchiveResult,
} from '../../importers/json-archive.ts';
import {
  exportArchiveZip,
  previewArchiveZip,
  type ExportZipResult,
  type PreviewZipResult,
} from '../../importers/zip-archive.ts';

export interface ArchiveTransferPort {
  exportJson: () => Promise<ExportArchiveResult>;
  exportMarkdown: () => Promise<MarkdownExportResult>;
  previewArchive: (
    text: string,
    options: { onIdCollision: 'reject' | 'remap' },
  ) => Promise<PreviewArchiveResult>;
  restoreArchive: (
    text: string,
    options: { onIdCollision: 'reject' | 'remap' },
  ) => Promise<RestoreArchiveResult>;
  exportZip: () => Promise<ExportZipResult>;
  previewZip: (
    bytes: Uint8Array,
    options: { onIdCollision: 'reject' | 'remap' },
  ) => Promise<PreviewZipResult>;
  restoreZip: (
    bytes: Uint8Array,
    options: { onIdCollision: 'reject' | 'remap' },
  ) => Promise<RestoreZipResult>;
}

export function createArchiveTransferPort(): ArchiveTransferPort {
  return {
    exportJson: () =>
      exportArchiveJson(openArchiveDatabase(), {
        exportedAt: new Date().toISOString(),
        appVersion: browser.runtime.getManifest().version,
      }),
    exportMarkdown: async () =>
      exportMarkdownTranscript(await readAllArchiveEntities(openArchiveDatabase())),
    previewArchive: (text, options) => previewArchiveImport(openArchiveDatabase(), text, options),
    restoreArchive: (text, options) =>
      restoreArchive(openArchiveDatabase(), text, {
        now: () => new Date().toISOString(),
        onIdCollision: options.onIdCollision,
      }),
    exportZip: () =>
      exportArchiveZip(openArchiveDatabase(), {
        exportedAt: new Date().toISOString(),
        appVersion: browser.runtime.getManifest().version,
      }),
    previewZip: (bytes, options) => previewArchiveZip(openArchiveDatabase(), bytes, options),
    restoreZip: (bytes, options) =>
      restoreZip(openArchiveDatabase(), bytes, {
        now: () => new Date().toISOString(),
        onIdCollision: options.onIdCollision,
      }),
  };
}
