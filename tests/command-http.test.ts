import { describe, expect, it } from 'vitest';
import type { BatchCommandResponse } from '../src/lib/commands';
import { adaptBatchCommandResponse } from '../src/lib/server/command-http';

describe('POST /api/commands response adapter', () => {
  it('maps a persistence failure to the documented HTTP 500 JSON response', () => {
    const serviceResult: BatchCommandResponse = {
      ok: false,
      error: {
        code: 'persistence-failed',
        message: 'The project could not be saved.',
        details: ['Controlled repository failure.']
      }
    };

    const response = adaptBatchCommandResponse(serviceResult);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      ok: false,
      error: {
        code: 'persistence-failed',
        message: 'The project could not be saved.',
        details: ['Controlled repository failure.']
      }
    });
  });
});
