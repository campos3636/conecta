const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createCallHarness } = require('./helpers/calls.cjs');

let prefs = {}, ui = {};
try { prefs = require('../preferences.js'); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
try { ui = require('../account-ui.js'); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }

const harness = createCallHarness();
const { client } = harness;
before(async () => { await harness.start(); });
after(async () => { await harness.stop(); });

const DEFAULT = { theme:'green', soundsEnabled:true, soundVolume:50 };
function memoryStorage() {
  const map = new Map();
  return {
    getItem:key => map.has(key) ? map.get(key) : null,
    setItem:(key,value) => map.set(key,String(value)),
    removeItem:key => map.delete(key),
    dump:() => map
  };
}
function storeFor(options = {}) {
  assert.equal(typeof prefs.createStore,'function','CamposPreferences.createStore must exist');
  return prefs.createStore({storage:memoryStorage(),writeRemote:async()=>{throw new Error('unexpected remote write');},...options});
}

test('preferences: ten named themes, unknown values fall back to green and limits are honest', () => {
  assert.equal(typeof prefs.normalizePreferences,'function');
  assert.equal(Array.isArray(prefs.THEMES),true);
  assert.equal(prefs.THEMES.length,10);
  assert.deepEqual(prefs.THEMES.map(item => item.id),['green','purple','blue','cyan','teal','yellow','orange','red','pink','gray']);
  for (const theme of prefs.THEMES) assert.equal(typeof theme.label,'string');
  assert.equal(prefs.normalizePreferences({theme:'missing'}).theme,'green');
  assert.equal(prefs.normalizePreferences(null).theme,'green');
  assert.deepEqual(prefs.normalizePreferences({theme:'purple',soundsEnabled:false,soundVolume:20}),{theme:'purple',soundsEnabled:false,soundVolume:20});
  assert.equal(prefs.normalizePreferences({soundVolume:-5}).soundVolume,0);
  assert.equal(prefs.normalizePreferences({soundVolume:500}).soundVolume,100);
  assert.equal(prefs.normalizePreferences({soundVolume:5.5}).soundVolume,50);
  assert.equal(prefs.normalizePreferences({soundsEnabled:'yes'}).soundsEnabled,true);
});

test('preferences: guest cache and account values stay in separate owners', async () => {
  const storage = memoryStorage();
  const store = storeFor({storage});
  store.activateGuest();
  assert.deepEqual(store.getSnapshot(),{owner:'guest',values:DEFAULT,saveState:'idle'});
  assert.deepEqual(await store.set({theme:'purple'}),{saved:true});
  assert.equal(JSON.parse(storage.getItem(prefs.GUEST_KEY)).theme,'purple');
  store.activateAccount('11111111-1111-4111-8111-111111111111',{theme:'blue',soundsEnabled:false,soundVolume:10});
  assert.deepEqual(store.getSnapshot().values,{theme:'blue',soundsEnabled:false,soundVolume:10});
  await store.set({soundVolume:30});
  assert.equal(JSON.parse(storage.getItem(prefs.GUEST_KEY)).theme,'purple','Account saves never rewrite the guest cache');
  store.activateGuest();
  assert.deepEqual(store.getSnapshot().values,{theme:'purple',soundsEnabled:true,soundVolume:50});
});

test('preferences: a completion for account A never replaces account B state', async () => {
  let releaseA;
  const store = storeFor({writeRemote:(owner,patch) => owner === 'A' ? new Promise(resolve => { releaseA = () => resolve(patch); }) : Promise.resolve(patch)});
  store.activateAccount('A',DEFAULT);
  const pending = store.set({theme:'purple'});
  await new Promise(setImmediate);
  store.activateAccount('B',{theme:'blue',soundsEnabled:false,soundVolume:25});
  releaseA();
  await pending;
  assert.equal(store.getSnapshot().owner,'B');
  assert.deepEqual(store.getSnapshot().values,{theme:'blue',soundsEnabled:false,soundVolume:25});
  assert.notEqual(store.getSnapshot().saveState,'saved');
});

test('preferences: rapid changes keep the newest preview and confirm the newest value', async () => {
  const writes = [], releases = [];
  const store = storeFor({writeRemote:(owner,patch) => { writes.push({...patch}); return new Promise(resolve => releases.push(() => resolve(patch))); }});
  store.activateAccount('A',DEFAULT);
  const first = store.set({theme:'purple'});
  const second = store.set({theme:'pink'});
  assert.equal(store.getSnapshot().values.theme,'pink','The preview follows the newest intent');
  await new Promise(setImmediate);
  releases[0]();
  await first;
  assert.equal(store.getSnapshot().values.theme,'pink','A late purple confirmation cannot roll the preview back');
  assert.equal(store.getSnapshot().saveState,'saving');
  await new Promise(setImmediate);
  releases[1]();
  await second;
  assert.equal(writes.at(-1).theme,'pink');
  assert.equal(store.getSnapshot().values.theme,'pink');
  assert.equal(store.getSnapshot().saveState,'saved');
});

test('preferences: a failed remote save is reported as an error, never as saved', async () => {
  const store = storeFor({writeRemote:async() => { throw new Error('offline'); }});
  store.activateAccount('A',DEFAULT);
  assert.deepEqual(await store.set({theme:'red'}),{saved:false});
  assert.equal(store.getSnapshot().values.theme,'red');
  assert.equal(store.getSnapshot().saveState,'error');
});

test('preferences: corrupted or unavailable storage never breaks a guest', async () => {
  const broken = {getItem(){throw new Error('blocked');},setItem(){throw new Error('quota');},removeItem(){throw new Error('blocked');}};
  const store = storeFor({storage:broken});
  store.activateGuest();
  assert.deepEqual(store.getSnapshot().values,DEFAULT);
  assert.deepEqual(await store.set({theme:'cyan'}),{saved:false});
  assert.equal(store.getSnapshot().values.theme,'cyan');
  assert.equal(store.getSnapshot().owner,'guest');
  const corrupt = memoryStorage();
  corrupt.setItem(prefs.GUEST_KEY,'{not json');
  const second = storeFor({storage:corrupt});
  second.activateGuest();
  assert.deepEqual(second.getSnapshot().values,DEFAULT);
});

test('preferences: a confirmed save survives reloading the same account', async () => {
  const server = {...DEFAULT};
  const writeRemote = async (owner,patch) => { Object.assign(server,patch); return {...server}; };
  const storage = memoryStorage();
  const store = storeFor({storage,writeRemote});
  store.activateAccount('A',server);
  assert.deepEqual(await store.set({theme:'teal'}),{saved:true});
  assert.equal(server.theme,'teal');
  const reloaded = storeFor({storage,writeRemote});
  reloaded.activateAccount('A',server);
  assert.equal(reloaded.getSnapshot().values.theme,'teal');
});

test('preferences: applyTheme only accepts known themes and marks the root', () => {
  assert.equal(typeof prefs.applyTheme,'function');
  const root = {dataset:{}};
  prefs.applyTheme('purple',root);
  assert.equal(root.dataset.theme,'purple');
  prefs.applyTheme('not-a-theme',root);
  assert.equal(root.dataset.theme,'green');
});

test('preferences: changing a theme sends no unrelated sound values to the server',async()=>{
  let received;
  const store=storeFor({writeRemote:async(owner,patch)=>{received=patch;return {theme:patch.theme,soundsEnabled:false,soundVolume:10};}});
  store.activateAccount('A',DEFAULT);await store.set({theme:'pink'});
  assert.deepEqual(received,{theme:'pink'});
  assert.deepEqual(store.getSnapshot().values,{theme:'pink',soundsEnabled:false,soundVolume:10});
});

test('account ui: ten themes change surfaces, stay local and fit a 390x844 screen', {timeout:90000}, async t => {
  const page = await client(t);
  await page.goto(harness.baseURL + '/sala.html?sala=teste');
  const trigger = page.locator('#account-open');
  await trigger.waitFor();
  await page.locator('#name').fill('Ana');
  await page.getByRole('button',{name:'Raposa',exact:true}).click();
  assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  await trigger.click();
  const panel = page.locator('#account-panel');
  await panel.waitFor({state:'visible'});
  assert.equal(await trigger.getAttribute('aria-expanded'),'true');
  assert.equal(await page.locator('[data-theme-choice]').count(),10);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.querySelector('#account-panel').contains(document.activeElement)),true,'Keyboard focus stays inside the panel');
  const backgrounds = new Set();
  for (const theme of ['green','purple','blue','cyan','teal','yellow','orange','red','pink','gray']) {
    await page.locator('[data-theme-choice="' + theme + '"]').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme),theme);
    backgrounds.add(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor));
  }
  assert.equal(backgrounds.size,10,'Every theme paints a distinct surface');
  await page.locator('[data-theme-choice="pink"]').click();
  assert.equal(await page.locator('#name').inputValue(),'Ana','Changing the theme preserves the name');
  assert.equal(await page.getByRole('button',{name:'Raposa',exact:true}).getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('#account-save-state').textContent(),/salv/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false,'Mobile has no horizontal overflow');
  const box = await panel.boundingBox();
  assert.ok(box && box.x >= 0 && box.width <= 390 && box.y >= 0 && box.height <= 844,'Panel fits the mobile viewport');
  const contrast = await page.evaluate(() => {
    const parse = value => value.match(/[\d.]+/g).slice(0,3).map(Number);
    const luminance = value => { const [r,g,b] = parse(value).map(part => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const card = document.querySelector('#welcome .card');
    const style = getComputedStyle(card), text = getComputedStyle(card.querySelector('h2'));
    const a = luminance(style.backgroundColor), b = luminance(text.color);
    return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05);
  });
  assert.ok(contrast >= 4.5,'Main headings stay readable in the pink theme');
  await page.reload();
  await page.locator('#account-open').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme),'pink','Guest theme survives reload');
  await page.locator('#account-open').focus();
  await page.keyboard.press('Enter');
  await page.locator('#account-panel').waitFor({state:'visible'});
  await page.keyboard.press('Escape');
  await page.locator('#account-panel').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => document.activeElement.id),'account-open','Escape returns focus to the trigger');
});

test('account ui: blocked or full storage still boots and applies guest themes', {timeout:90000}, async t => {
  const blocked = await client(t,null,false,'Teste','Controle',{initScript:() => {
    Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new DOMException('blocked','SecurityError');}});
  }});
  await blocked.locator('#account-open').click();
  await blocked.locator('[data-theme-choice="cyan"]').click();
  assert.equal(await blocked.evaluate(() => document.documentElement.dataset.theme),'cyan');
  await blocked.locator('#account-close').click();
  await blocked.locator('#create').click();
  await blocked.waitForURL('**/sala.html?**');
  assert.equal(await blocked.locator('#name').isVisible(),true);

  const full = await client(t,null,false,'Teste','Controle',{initScript:() => {
    Storage.prototype.setItem = function(){ throw new DOMException('full','QuotaExceededError'); };
  }});
  await full.locator('#account-open').click();
  await full.locator('[data-theme-choice="orange"]').click();
  assert.equal(await full.evaluate(() => document.documentElement.dataset.theme),'orange');
  assert.match(await full.locator('#account-save-state').textContent(),/não|falh|erro/i,'A failed local save is not called saved');
});
