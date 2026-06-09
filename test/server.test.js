import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPrivateAddress, parseTargetUrl, rewriteHtml } from '../src/server.js';

test('parseTargetUrl accepts only absolute HTTP(S) URLs without credentials', () => {
  assert.equal(parseTargetUrl('https://example.com/path').href, 'https://example.com/path');
  assert.throws(() => parseTargetUrl('/relative'), /absolute/);
  assert.throws(() => parseTargetUrl('file:///etc/passwd'), /Only http/);
  assert.throws(() => parseTargetUrl('https://user:pass@example.com'), /Credentials/);
});

test('isPrivateAddress blocks local and private ranges', () => {
  assert.equal(isPrivateAddress('127.0.0.1'), true);
  assert.equal(isPrivateAddress('10.2.3.4'), true);
  assert.equal(isPrivateAddress('172.16.0.10'), true);
  assert.equal(isPrivateAddress('192.168.1.5'), true);
  assert.equal(isPrivateAddress('::1'), true);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
});

test('rewriteHtml rewrites navigational attributes while preserving ignored schemes', () => {
  const html = '<html><head><title>x</title></head><body><a href="/docs">Docs</a><img src="https://cdn.example/image.png"><a href="mailto:test@example.com">Mail</a></body></html>';
  const rewritten = rewriteHtml(html, new URL('https://example.com/start/page.html'));

  assert.match(rewritten, /href="\/proxy\?url=https%3A%2F%2Fexample.com%2Fdocs"/);
  assert.match(rewritten, /src="\/proxy\?url=https%3A%2F%2Fcdn.example%2Fimage.png"/);
  assert.match(rewritten, /href="mailto:test@example.com"/);
});

test('home page renders the proxy form', async () => {
  const { createServer } = await import('../src/server.js');
  const server = createServer();
  await listen(server);

  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(body, /Utopia Proxy/);
    assert.match(body, /action="\/proxy"/);
    assert.match(body, /href="\/styles.css"/);
  } finally {
    await close(server);
  }
});


test('static assets are served for the site', async () => {
  const { createServer } = await import('../src/server.js');
  const server = createServer();
  await listen(server);

  try {
    const port = server.address().port;
    const cssResponse = await fetch(`http://127.0.0.1:${port}/styles.css`);
    const jsResponse = await fetch(`http://127.0.0.1:${port}/app.js`);

    assert.equal(cssResponse.status, 200);
    assert.match(await cssResponse.text(), /Utopia Proxy|proxy-form|hero/);
    assert.equal(jsResponse.status, 200);
    assert.match(await jsResponse.text(), /proxy-form/);
  } finally {
    await close(server);
  }
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
