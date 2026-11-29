const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {createAccountHarness,IDS,CONFIG} = require('./helpers/accounts.cjs');
let api = {};
try { api = require('../account-client.js'); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
let oldLocation;
before(()=>{ oldLocation=globalThis.location; globalThis.location={href:'https://campos3636.github.io/conecta/sala.html?sala=hello'}; });
after(()=>{ if(oldLocation===undefined) delete globalThis.location; else globalThis.location=oldLocation; });
function service(t,harness,options={}) {
  assert.equal(typeof api.createService,'function','Account service must implement the approved interface');
  const value=api.createService({config:harness.config,loadClient:harness.loadClient,fetcher:harness.fetcher,...options});
  t.after(async()=>{value.dispose(); await harness.close();});
  return value;
}

test('accounts: missing configuration never loads an SDK or makes account requests',async t=>{
  const h=createAccountHarness(); let loads=0;
  const account=service(t,h,{config:{url:'',publishableKey:''},loadClient:async()=>{loads++;throw new Error('Must not load');}});
  await account.start();
  assert.equal(account.getSnapshot().status,'unconfigured'); assert.equal(loads,0); assert.equal(h.state.calls.length,0);
  await assert.rejects(account.signIn({email:'a@example.invalid',password:'Test-password-1!'}),{code:'NOT_CONFIGURED'});
});
test('accounts: privileged keys and insecure cloud configuration are rejected without requests',async t=>{
  for(const config of [{...CONFIG,publishableKey:'sb_secret_NEVER_IN_BROWSER'},{...CONFIG,url:'http://example.supabase.co'},{...CONFIG,url:CONFIG.url+'/?token=secret'}]) {
    const h=createAccountHarness();const account=service(t,h,{config});await account.start();
    assert.equal(account.getSnapshot().status,'unconfigured');assert.equal(h.state.calls.length,0);
  }
});
test('accounts: unavailable SDK resolves into an honest error state, not a fake login',async t=>{
  const h=createAccountHarness(),account=service(t,h,{loadClient:async()=>{throw new Error('private upstream failure');}});
  await account.start(); assert.equal(account.getSnapshot().status,'error'); assert.equal(account.getSnapshot().userId,null);
  assert.equal(JSON.stringify(account.getSnapshot()).includes('private upstream failure'),false);
});
test('accounts: initial profile follows server-validated token, not stored user claims',async t=>{
  const h=createAccountHarness();await h.claimSession('A','B'); const account=service(t,h);await account.start();
  const snapshot=account.getSnapshot();assert.equal(snapshot.userId,IDS.B);assert.equal(snapshot.profile.username,'lucas');
  assert.deepEqual(snapshot.preferences,{theme:'blue',soundsEnabled:false,soundVolume:25});
  assert.equal(h.state.loadOptions[0].storageKey,'campos-calls-auth-v1');
  assert.equal(/access_token|refresh_token|@calls\.example|test-signature/.test(JSON.stringify(snapshot)),false);
});
test('accounts: signup normalizes username and returns email confirmation without retaining password',async t=>{
  const h=createAccountHarness(),account=service(t,h);await account.start();
  const result=await account.signUp({email:'new@calls.example.invalid',password:'Test-password-1!',username:'RoGeR_1',displayName:' Roger '});
  assert.equal(result.confirmationRequired,true);assert.equal(account.getSnapshot().status,'confirmation-required');assert.equal(account.getSnapshot().userId,null);
  const call=h.state.calls.find(item=>item.path==='/auth/v1/signup');
  assert.equal(call.body.data.username,'roger_1'); assert.equal(call.body.data.display_name,'Roger');
  assert.equal(call.query.redirect_to,'https://campos3636.github.io/conecta/index.html');
  assert.equal(JSON.stringify(account.getSnapshot()).includes('Test-password'),false);
});
test('accounts: reset email returns to a real GitHub Pages recovery URL',async t=>{
  const h=createAccountHarness(),account=service(t,h);await account.start();await account.requestPasswordReset('a@calls.example.invalid');
  const request=h.state.calls.find(item=>item.path==='/auth/v1/recover');
  assert.equal(request.query.redirect_to,'https://campos3636.github.io/conecta/index.html?account=recovery');
});
test('accounts: password recovery updates the verified owner without publishing the password',async t=>{
  const h=createAccountHarness();await h.seed('A');const account=service(t,h);await account.start();
  await account.finishPasswordReset('Different-password-2!');
  const update=h.state.calls.find(item=>item.path==='/auth/v1/user'&&item.method==='PUT');
  assert.equal(update.owner,IDS.A);assert.equal(update.body.password,'Different-password-2!');
  assert.equal(JSON.stringify(account.getSnapshot()).includes('Different-password'),false);
});
test('accounts: malformed signup is rejected before sending credentials',async t=>{
  const h=createAccountHarness(),account=service(t,h);await account.start();
  for(const patch of [{username:'ab'},{username:'a'.repeat(25)},{displayName:' '},{displayName:'a'.repeat(31)},{password:'short'}]) {
    await assert.rejects(account.signUp({email:'new@example.invalid',password:'Test-password-1!',username:'roger',displayName:'Roger',...patch}),{code:'INVALID_PROFILE'});
  }
  assert.equal(h.state.calls.filter(item=>item.path==='/auth/v1/signup').length,0);
});
test('accounts: own saves use an authenticated owner and preserve untouched preferences',async t=>{
  const h=createAccountHarness();await h.seed('A');const account=service(t,h);await account.start();
  assert.deepEqual(await account.savePreferences({theme:'pink'},{expectedUserId:IDS.A}),{theme:'pink',soundsEnabled:true,soundVolume:50});
  const profile=await account.saveProfile({displayName:'Rogério'},{expectedUserId:IDS.A});assert.equal(profile.displayName,'Rogério');
  assert.equal(h.state.preferences[IDS.B].theme,'blue');
  const before=h.state.calls.length;
  await assert.rejects(account.savePreferences({theme:'red'},{expectedUserId:IDS.B}),{code:'ACCOUNT_CHANGED'});
  assert.equal(h.state.calls.length,before);
});
test('accounts: late account A loading never replaces successful account B login',async t=>{
  const h=createAccountHarness();await h.seed('A'); const gate=h.delayNext(req=>req.path==='/rest/v1/profiles'&&req.owner===IDS.A);
  const account=service(t,h),initial=account.start();await gate.entered;
  await account.signIn({email:'b@calls.example.invalid',password:'Test-password-1!'});
  assert.equal(account.getSnapshot().userId,IDS.B);
  gate.release();await initial;
  assert.equal(account.getSnapshot().userId,IDS.B); assert.equal(account.getSnapshot().preferences.theme,'blue');
});
test('accounts: an expired token blocks mutation and keeps the cached profile read-only',async t=>{
  const h=createAccountHarness();await h.seed('A');const account=service(t,h);await account.start();
  h.state.failUser=true;
  await assert.rejects(account.savePreferences({theme:'red'},{expectedUserId:IDS.A}),{code:'AUTH_REQUIRED'});
  assert.equal(account.getSnapshot().status,'reauth-required');assert.equal(account.getSnapshot().userId,IDS.A);
  assert.equal(h.state.preferences[IDS.A].theme,'purple');
  assert.equal(h.state.calls.filter(item=>item.path.endsWith('/save_my_preferences')).length,0);
});
test('accounts: unconfirmed server identity does not unlock profile or friend operations',async t=>{
  const h=createAccountHarness();await h.seed('pending');const account=service(t,h);await account.start();
  assert.equal(account.getSnapshot().status,'confirmation-required');assert.equal(account.getSnapshot().userId,null);
  await assert.rejects(account.rpc('list_my_friends',{}),{code:'AUTH_REQUIRED'});
  assert.equal(h.state.calls.some(item=>item.path.startsWith('/rest/v1/')),false);
});
test('accounts: backend failure is sanitized instead of leaking SQL details or changing ownership',async t=>{
  const h=createAccountHarness();await h.seed('A');const account=service(t,h);await account.start();
  h.state.rpcError={code:'XX000',message:'private server detail access_token=not-real'};
  await assert.rejects(account.savePreferences({theme:'red'},{expectedUserId:IDS.A}),error=>error.code==='REQUEST_FAILED'&&!error.message.includes('private'));
  assert.equal(account.getSnapshot().userId,IDS.A);assert.equal(account.getSnapshot().preferences.theme,'purple');
});
test('accounts: explicit logout removes the prior account profile and preferences',async t=>{
  const h=createAccountHarness();await h.seed('A');const account=service(t,h);await account.start();await account.signOut();
  assert.equal(account.getSnapshot().status,'guest');assert.equal(account.getSnapshot().profile,null);assert.equal(account.getSnapshot().preferences,null);
});
test('accounts: disposal cancels delayed private state publication',async t=>{
  const h=createAccountHarness();await h.seed('A');const gate=h.delayNext(req=>req.path==='/rest/v1/profiles');const account=service(t,h),starting=account.start();
  await gate.entered;account.dispose();gate.release();await starting;
  assert.equal(account.getSnapshot().userId,null);
  await assert.rejects(account.savePreferences({theme:'red'},{expectedUserId:IDS.A}),{code:'DISPOSED'});
});
