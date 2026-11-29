const {test} = require('node:test');
const assert = require('node:assert/strict');
const {localConfiguration} = require('./helpers/backend.cjs');

test('account backend test guard refuses cloud URLs before connecting', () => {
  for (const url of ['https://example.supabase.co','http://127.0.0.1.example.com','http://user:pass@localhost:54321','https://127.0.0.1:54321']) {
    assert.throws(() => localConfiguration({CAMPOS_TEST_SUPABASE_URL:url,CAMPOS_TEST_PUBLIC_KEY:'test-public',CAMPOS_TEST_ADMIN_KEY:'test-secret'}));
  }
  assert.equal(localConfiguration({CAMPOS_TEST_SUPABASE_URL:'http://127.0.0.1:54321',CAMPOS_TEST_PUBLIC_KEY:'test-public',CAMPOS_TEST_ADMIN_KEY:'test-secret'}).url,'http://127.0.0.1:54321');
});
