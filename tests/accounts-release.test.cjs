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
  for(const file of ['index.html','sala.html']){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    const assets=[...text.matchAll(/(?:src|href)="([^"#]+\.(?:js|css)(?:\?[^\"]*)?)"/g)].map(match=>match[1]).filter(url=>!url.startsWith('https:'));
    assert.ok(assets.length>=10);
    for(const asset of assets){
      assert.equal(new URL(asset,'https://example.invalid/').searchParams.get('v'),'connection-quality-1',asset);
      assert.equal((await page.request.get(harness.baseURL+'/'+asset)).status(),200,asset);
    }
  }
});
test('accounts release: public configuration stays empty and guest calls work without an SDK',async t=>{
  const source=fs.readFileSync(path.join(root,'account-config.js'),'utf8');
  const context={window:{}};vm.runInNewContext(source,context);
  assert.equal(context.window.CAMPOS_ACCOUNTS_CONFIG.url,'');
  assert.equal(context.window.CAMPOS_ACCOUNTS_CONFIG.publishableKey,'');
  const page=await harness.client(t,'release'+Date.now(),true);
  assert.equal(await page.evaluate(()=>Boolean(window.supabase)),false);
  assert.equal(await page.locator('#meeting').isVisible(),true);
  const packet=await page.evaluate(()=>localProfile());
  assert.deepEqual(Object.keys(packet).sort(),['avatar','cameraOn','micOn','reference']);
  assert.equal(packet.reference,null);
});
