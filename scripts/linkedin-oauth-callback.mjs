import 'dotenv/config';
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const clientId = process.env.LINKEDIN_CLIENT_ID;
const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
const redirectUri = process.env.LINKEDIN_REDIRECT_URI || 'http://localhost:3000/auth/linkedin/callback';
const scope = process.env.LINKEDIN_OAUTH_SCOPE || 'w_organization_social';

if (!clientId || !clientSecret) {
  console.error('Missing LINKEDIN_CLIENT_ID or LINKEDIN_CLIENT_SECRET in .env');
  process.exit(1);
}

const callback = new URL(redirectUri);
if (callback.hostname !== 'localhost' || callback.pathname !== '/auth/linkedin/callback') {
  console.error('For this local helper, LINKEDIN_REDIRECT_URI must use localhost and /auth/linkedin/callback.');
  process.exit(1);
}

const state = randomBytes(24).toString('hex');
const authUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
authUrl.search = new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  state,
  scope,
}).toString();

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', redirectUri);
  if (requestUrl.pathname !== callback.pathname) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }

  const returnedState = requestUrl.searchParams.get('state') || '';
  const expected = Buffer.from(state);
  const received = Buffer.from(returnedState);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('OAuth state check failed. Close this window and restart the helper.');
    return;
  }

  const error = requestUrl.searchParams.get('error');
  if (error) {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('LinkedIn authorization was not completed. You can close this window.');
    console.error('LinkedIn authorization error:', error, requestUrl.searchParams.get('error_description') || '');
    server.close();
    return;
  }

  const code = requestUrl.searchParams.get('code');
  if (!code) {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('No authorization code was returned.');
    return;
  }

  try {
    const tokenResponse = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    console.log('\nLinkedIn access token (copy it into your local .env; do not share or commit it):\n');
    console.log(tokenData.access_token);
    console.log('\nExpires in seconds:', tokenData.expires_in ?? 'not provided');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<h2>LinkedIn authorization successful</h2><p>Your access token was printed in the terminal. You may close this window.</p>');
  } catch (err) {
    console.error('Token exchange failed:', String(err));
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('Token exchange failed. Check the VS Code terminal for details.');
  } finally {
    server.close();
  }
});

server.listen(Number(callback.port || 3000), callback.hostname, () => {
  console.log('LinkedIn OAuth callback listening at:', redirectUri);
  console.log('\nOpen this URL in your browser and authorize the app:\n');
  console.log(authUrl.toString());
  console.log('\nKeep this terminal open until authorization completes.');
});
