import { timingSafeEqual } from 'node:crypto';

interface PublishRequest {
  method?: string;
  headers: {
    authorization?: string;
  };
  body?: unknown;
}

interface PublishResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

interface DispatchOptions {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
}

interface WorkflowInputs {
  dry_run: boolean;
  posts_count: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseInputs(body: unknown): WorkflowInputs | null {
  if (body === undefined) {
    return { dry_run: true, posts_count: 1 };
  }

  if (!isRecord(body)) {
    return null;
  }

  const dryRun = body.dry_run === undefined ? true : body.dry_run;
  const postsCount = body.posts_count === undefined ? 1 : body.posts_count;

  if (typeof dryRun !== 'boolean' || typeof postsCount !== 'number' ||
      !Number.isInteger(postsCount) || postsCount < 1) {
    return null;
  }

  return { dry_run: dryRun, posts_count: postsCount };
}

function hasValidBearerToken(authorization: string | undefined, secret: string): boolean {
  if (!authorization?.startsWith('Bearer ')) {
    return false;
  }

  const provided = Buffer.from(authorization.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function sendJson(response: PublishResponse, statusCode: number, body: object): void {
  response.statusCode = statusCode;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}

export async function handlePublishDispatch(
  request: PublishRequest,
  response: PublishResponse,
  options: DispatchOptions = {},
): Promise<void> {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  const env = options.env ?? process.env;
  const triggerSecret = env.PUBLISH_TRIGGER_SECRET;
  const githubToken = env.GITHUB_ACTIONS_TOKEN;
  const repository = env.GITHUB_REPOSITORY;

  if (!triggerSecret || !githubToken || !repository) {
    sendJson(response, 503, { error: 'Publish trigger is not configured' });
    return;
  }

  if (!hasValidBearerToken(request.headers.authorization, triggerSecret)) {
    sendJson(response, 401, { error: 'Unauthorized' });
    return;
  }

  const inputs = parseInputs(request.body);
  if (!inputs) {
    sendJson(response, 400, {
      error: 'Expected JSON with optional boolean dry_run and positive integer posts_count',
    });
    return;
  }

  const repositoryParts = repository.split('/');
  if (repositoryParts.length !== 2 || repositoryParts.some((part) => !/^[\w.-]+$/.test(part))) {
    sendJson(response, 503, { error: 'GITHUB_REPOSITORY must be in owner/repository format' });
    return;
  }

  const [owner, name] = repositoryParts;
  const ref = env.GITHUB_REF || 'main';
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` +
    `/actions/workflows/daily-publishing.yml/dispatches`;
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const result = await fetchImpl(url, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${githubToken}`,
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({
        ref,
        inputs: {
          dry_run: String(inputs.dry_run),
          posts_count: String(inputs.posts_count),
        },
      }),
    });

    if (!result.ok) {
      const details = await result.text();
      console.error('GitHub workflow dispatch failed', {
        status: result.status,
        details: details.slice(0, 500),
      });
      sendJson(response, 502, { error: 'Could not dispatch the publishing workflow' });
      return;
    }

    sendJson(response, 202, {
      message: 'Publishing workflow dispatched',
      dry_run: inputs.dry_run,
      posts_count: inputs.posts_count,
    });
  } catch (error) {
    console.error('GitHub workflow dispatch request failed', { error: String(error) });
    sendJson(response, 502, { error: 'Could not reach GitHub to dispatch the publishing workflow' });
  }
}
