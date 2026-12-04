import type { BatchCommandResponse } from '$lib/commands';

type CommandHttpStatus = 200 | 404 | 409 | 422 | 500;

export interface CommandHttpResponse {
  body: BatchCommandResponse;
  status: CommandHttpStatus;
}

export function adaptBatchCommandResponse(result: BatchCommandResponse): CommandHttpResponse {
  if (result.ok) return { body: result, status: 200 };

  const status =
    result.error.code === 'revision-conflict'
      ? 409
      : result.error.code === 'project-not-found'
        ? 404
        : result.error.code === 'operation-rejected'
          ? 422
          : 500;
  return { body: result, status };
}
