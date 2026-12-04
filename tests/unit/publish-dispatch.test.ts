import { describe, expect, it, vi } from 'vitest';
import { handlePublishDispatch } from '../../src/api/publish-dispatch.js';

const env = {
  PUBLISH_TRIGGER_SECRET: 'trigger-secret',
  GITHUB_ACTIONS_TOKEN: 'github-token',
  GITHUB_REPOSITORY: 'Celine-dev9/post-autonomous',
};

function createResponse() {
  return {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
    end(body = '') {
      this.body = body;
    },
  };
}

describe('Vercel publishing trigger', () => {
  it('only accepts POST requests', async () => {
    const fetchImpl = vi.fn();
    const response = createResponse();

    await handlePublishDispatch(
      { method: 'GET', headers: {} },
      response,
      { env, fetchImpl },
    );

    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe('POST');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects requests without the configured bearer token', async () => {
    const fetchImpl = vi.fn();
    const response = createResponse();

    await handlePublishDispatch(
      { method: 'POST', headers: { authorization: 'Bearer invalid' } },
      response,
      { env, fetchImpl },
    );

    expect(response.statusCode).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('dispatches a dry run by default', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const response = createResponse();

    await handlePublishDispatch(
      {
        method: 'POST',
        headers: { authorization: 'Bearer trigger-secret' },
      },
      response,
      { env, fetchImpl },
    );

    expect(response.statusCode).toBe(202);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.github.com/repos/Celine-dev9/post-autonomous/actions/workflows/daily-publishing.yml/dispatches',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          ref: 'main',
          inputs: { dry_run: 'true', posts_count: '1' },
        }),
      }),
    );
  });

  it('passes validated live-run options to GitHub Actions', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const response = createResponse();

    await handlePublishDispatch(
      {
        method: 'POST',
        headers: { authorization: 'Bearer trigger-secret' },
        body: { dry_run: false, posts_count: 2 },
      },
      response,
      { env, fetchImpl },
    );

    expect(response.statusCode).toBe(202);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          ref: 'main',
          inputs: { dry_run: 'false', posts_count: '2' },
        }),
      }),
    );
  });

  it('rejects invalid workflow inputs without dispatching', async () => {
    const fetchImpl = vi.fn();
    const response = createResponse();

    await handlePublishDispatch(
      {
        method: 'POST',
        headers: { authorization: 'Bearer trigger-secret' },
        body: { dry_run: 'false', posts_count: 0 },
      },
      response,
      { env, fetchImpl },
    );

    expect(response.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
