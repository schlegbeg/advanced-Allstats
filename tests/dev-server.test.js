const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { parseRequestTarget, resolveStaticPath } = require('../scripts/dev-server.cjs');

const distDirectory = path.resolve('test-output', 'dist');

test('local server decodes request paths and rejects malformed encodings and backslashes', () => {
  assert.deepEqual(parseRequestTarget('/assets/js/profile.js?cache=1'), {
    pathname: '/assets/js/profile.js',
    queryString: 'cache=1',
  });
  assert.equal(parseRequestTarget('/assets/%E0%A4%A').error, 400);
  assert.equal(parseRequestTarget('/assets%5c..%5cpackage.json').error, 400);
});

test('static paths stay within dist and reject traversal, hidden files, and encoded separators', () => {
  const traversal = parseRequestTarget('/%2e%2e/package.json');
  assert.equal(resolveStaticPath(distDirectory, traversal.pathname), null);
  assert.equal(resolveStaticPath(distDirectory, '/../dist-copy/package.json'), null);
  assert.equal(resolveStaticPath(distDirectory, '/.git/config'), null);
  assert.equal(resolveStaticPath(distDirectory, '/assets/%2e%2e/package.json'), null);
  assert.equal(resolveStaticPath(distDirectory, '/assets%2f..%2fpackage.json'), null);
});

test('static resolver maps only the site root to index and resolves public files', () => {
  assert.equal(resolveStaticPath(distDirectory, '/'), path.join(distDirectory, 'index.html'));
  assert.equal(
    resolveStaticPath(distDirectory, '/assets/js/profile.js'),
    path.join(distDirectory, 'assets', 'js', 'profile.js'),
  );
});
