export type CreateProjectRequest =
  | { operation: 'create'; filename: string; title: string }
  | { operation: 'clone'; filename: string; title: string; sourceProject: string };

export const PROJECT_OPERATION_REFERENCE: readonly {
  operation: CreateProjectRequest['operation'];
  description: string;
  example: CreateProjectRequest;
}[] = [
  {
    operation: 'create',
    description: 'Create a validated empty project without overwriting an existing file.',
    example: { operation: 'create', filename: 'release-plan.json', title: 'Release plan' }
  },
  {
    operation: 'clone',
    description: 'Clone a project with new project, work-item, and person identities and remapped references.',
    example: {
      operation: 'clone',
      filename: 'release-plan-copy.json',
      title: 'Release plan copy',
      sourceProject: 'release-plan.json'
    }
  }
];

export type CreateProjectResponse =
  | { ok: true; project: string }
  | { ok: false; error: { message: string; details?: string[] } };

const RESERVED_PROJECT_FILENAMES = new Set(['example-project.json', 'config.json']);

export function isManagedProjectFilename(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) && !RESERVED_PROJECT_FILENAMES.has(name);
}

export type ParseProjectRequestResult = { ok: true; value: CreateProjectRequest } | { ok: false; error: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === [...expected].sort()[index]);
}

export function parseCreateProjectRequest(input: unknown): ParseProjectRequestResult {
  if (!record(input)) return { ok: false, error: 'Request body must be an object.' };
  const operation = input.operation;
  const expected =
    operation === 'clone' ? ['filename', 'operation', 'sourceProject', 'title'] : ['filename', 'operation', 'title'];
  if (!exactKeys(input, expected)) return { ok: false, error: 'Request contains missing or unknown fields.' };
  if (operation !== 'create' && operation !== 'clone') return { ok: false, error: 'Unknown project operation.' };
  if (typeof input.filename !== 'string' || !isManagedProjectFilename(input.filename.trim()))
    return { ok: false, error: 'Use a safe .json filename containing letters, numbers, dots, dashes, or underscores.' };
  if (typeof input.title !== 'string' || !input.title.trim()) return { ok: false, error: 'Project title is required.' };
  if (operation === 'clone') {
    if (typeof input.sourceProject !== 'string' || !isManagedProjectFilename(input.sourceProject.trim()))
      return { ok: false, error: 'Source project is invalid.' };
    return {
      ok: true,
      value: {
        operation,
        filename: input.filename.trim(),
        title: input.title.trim(),
        sourceProject: input.sourceProject.trim()
      }
    };
  }
  return { ok: true, value: { operation, filename: input.filename.trim(), title: input.title.trim() } };
}
