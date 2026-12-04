const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createCallHarness}=require('./helpers/calls.cjs');
const harness=createCallHarness();before(()=>harness.start());after(()=>harness.stop());
test('every background paints its full-page layer rather than only changing its preview',async t=>{
  const page=await harness.client(t);
  await page.locator('#account-open').click();
  for(const id of ['gamer','plain','aurora','grid','stars','landscape']){
    await page.locator('[data-background-choice='+id+']').click();
    const painted=await page.evaluate(()=>{
      const style=getComputedStyle(document.body,'::before');
      return {image:style.backgroundImage,opacity:Number(style.opacity),selected:document.documentElement.dataset.background};
    });
    assert.equal(painted.selected,id);
    if(id==='plain')assert.equal(painted.opacity,0);
    else{
      assert.notEqual(painted.image,'none',id+' must actually paint the page, not just the preview');
      assert.ok(painted.opacity>0,id+' must be visible');
    }
  }
  await page.reload();await page.locator('#account-open').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.background),'landscape','Guest selection survives reload');
});
test('home and room headers no longer show a prototype badge',async t=>{
  const page=await harness.client(t);
  assert.equal(await page.locator('header .badge').count(),0);
  await page.goto(harness.baseURL+'/sala.html?sala=visualtest');
  assert.equal(await page.locator('header .badge').count(),0);
});
