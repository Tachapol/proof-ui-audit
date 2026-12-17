import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ProjectSummary } from '@/lib/project/backend/measurements';
import type { ChecklistSummary } from '@/lib/checklist/types';
import { ProjectIdSchema } from '../ids';
import { AuditCheckpointSchema, EvidenceRecordSchema, PageCoverageSummarySchema, ProjectWorkspaceDocumentSchema } from '../schema';
import { ProjectApiError } from './contracts';

const SnapshotSchema = z.object({
  project: ProjectWorkspaceDocumentSchema,
  htmlByPage: z.record(z.string()),
  results: z.record(z.record(z.object({
    summary: z.custom<ChecklistSummary | ProjectSummary>((value) =>
      typeof value === 'object' && value !== null && 'items' in value && Array.isArray(value.items)),
    coverage: PageCoverageSummarySchema,
    checkpoint: AuditCheckpointSchema.optional(),
    evidence: z.array(EvidenceRecordSchema).optional(),
  }))),
});

export type ProjectSnapshot = z.infer<typeof SnapshotSchema>;

const backendGlobals = globalThis as typeof globalThis & {
  proofuiProjectLocks?: Map<string, Promise<unknown>>;
};
const locks = backendGlobals.proofuiProjectLocks ??= new Map();

function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export class ProjectStore {
  readonly directory: string;

  constructor(directory = process.env.PROOFUI_PROJECT_DATA_DIR ?? '.proofui-data/projects') {
    this.directory = path.resolve(directory);
  }

  async listIds(): Promise<string[]> {
    try {
      const files = await readdir(this.directory);
      return files.filter((file) => file.endsWith('.json'))
        .map((file) => file.slice(0, -5))
        .filter((id) => ProjectIdSchema.safeParse(id).success).sort();
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }

  async read(projectId: string): Promise<ProjectSnapshot> {
    const file = this.file(projectId);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (isMissing(error)) throw new ProjectApiError('not_found', 'Project does not exist.');
      throw error;
    }
    const snapshot = SnapshotSchema.parse(JSON.parse(text));
    if (snapshot.project.projectId !== projectId) throw new Error('Stored project ID mismatch.');
    return snapshot;
  }

  async create(snapshot: ProjectSnapshot) {
    await this.write(snapshot);
  }

  async update<T>(
    projectId: string,
    change: (snapshot: ProjectSnapshot) => { value: T; changed: boolean },
  ): Promise<T> {
    const file = this.file(projectId);
    const previous = locks.get(file) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      const snapshot = await this.read(projectId);
      const result = change(snapshot);
      if (result.changed) await this.write(snapshot);
      return result.value;
    });
    locks.set(file, next);
    try {
      return await next;
    } finally {
      if (locks.get(file) === next) locks.delete(file);
    }
  }

  private file(projectId: string) {
    return path.join(this.directory, ProjectIdSchema.parse(projectId) + '.json');
  }

  private async write(snapshot: ProjectSnapshot) {
    const validated = SnapshotSchema.parse(snapshot);
    const file = this.file(validated.project.projectId);
    const temporary = file + '.' + randomUUID() + '.tmp';
    await mkdir(this.directory, { recursive: true });
    try {
      await writeFile(temporary, JSON.stringify(validated), { mode: 0o600, flag: 'wx', flush: true });
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    }
  }
}
