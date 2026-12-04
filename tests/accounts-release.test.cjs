const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createCallHarness}=require('./helpers/calls.cjs');
const harness=createCallHarness();
before(()=>harness.start());after(()=>harness.stop());
const root=path.join(__dirname,'..');
test('accounts release: complete static assets share the final combined version',async t=>{
  const page=await harness.client(t);
  for(const file of ['index.html','sala.html','login.html']){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    const assets=[...text.matchAll(/(?:src|href)="([^"#]+\.(?:js|css)(?:\?[^\"]*)?)"/g)].map(match=>match[1]).filter(url=>!url.startsWith('https:'));
    assert.ok(assets.length>=8);
    for(const asset of assets){
      assert.equal(new URL(asset,'https://example.invalid/').searchParams.get('v'),asset.startsWith('social-ui.css')?'background-fix-1':'social-ui-1',asset);
      assert.equal((await page.request.get(harness.baseURL+'/'+asset)).status(),200,asset);
    }
  }
});
test('accounts release: configuration contains only public keys and isolated guests work without an SDK',async t=>{
  const source=fs.readFileSync(path.join(root,'account-config.js'),'utf8');
  const context={window:{}};vm.runInNewContext(source,context);
  const config=context.window.CAMPOS_ACCOUNTS_CONFIG;
  assert.deepEqual(Object.keys(config).sort(),['publishableKey','url']);
  assert.ok(config.url==='' || /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url));
  assert.ok(config.publishableKey==='' || /^sb_publishable_[a-zA-Z0-9_-]+$/.test(config.publishableKey));
  const page=await harness.client(t,'release'+Date.now(),true);
  assert.equal(await page.evaluate(()=>Boolean(window.supabase)),false);
  assert.equal(await page.locator('#meeting').isVisible(),true);
  const packet=await page.evaluate(()=>localProfile());
  assert.deepEqual(Object.keys(packet).sort(),['avatar','cameraOn','micOn','reference']);
  assert.equal(packet.reference,null);
});
