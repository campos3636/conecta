const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createCallHarness}=require('./helpers/calls.cjs');
const harness=createCallHarness();
before(()=>harness.start());after(()=>harness.stop());
let friends={};
try {friends=require('../friends.js');} catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
function fixture(){
  const state={status:'authenticated',userId:A},calls=[];
  const account={getSnapshot:()=>({...state}),rpc:async(name,args,options)=>{
    calls.push({name,args,options});
    if(name==='list_my_friends')return {friends:[],incoming:[],outgoing:[]};
    if(name==='find_profile')return {id:B,username:'bia',displayName:'Bia',avatar:'cat',avatarPath:null};
    if(name==='request_friend')return {status:'outgoing',relationship_id:B};
    return null;
  }};
  function create(){assert.equal(typeof friends.create,'function');return friends.create({account});}
  return {account,state,calls,create};
}
test('friends: exact username search rejects email and wildcard enumeration before requests',async()=>{
  const h=fixture(),service=h.create();
  const profile=await service.search('@BiA');
  assert.equal(profile.username,'bia');
  assert.deepEqual(h.calls[0].args,{username:'bia'});
  for(const invalid of ['bia@example.com','%','*','','ab','has space'])await assert.rejects(service.search(invalid));
  assert.equal(h.calls.length,1);
});
test('friends: requests and responses bind the confirmed owner and validate actions',async()=>{
  const h=fixture(),service=h.create();
  assert.deepEqual(await service.list(),{friends:[],incoming:[],outgoing:[]});
  assert.equal((await service.request('bia')).status,'outgoing');
  await service.respond(B,'accept');
  assert.equal(h.calls[2].name,'respond_friend');
  assert.deepEqual(h.calls[2].args,{relationship_id:B,action:'accept'});
  for(const call of h.calls)assert.equal(call.options.expectedUserId,A);
  await assert.rejects(service.respond(B,'force-accept'));
  await assert.rejects(service.respond('../bad','remove'));
  assert.equal(h.calls.length,3);
});
test('friends: guest access is blocked without contacting the backend',async()=>{
  const h=fixture(),service=h.create();h.state.status='guest';h.state.userId=null;
  for(const action of [()=>service.list(),()=>service.search('bia'),()=>service.request('bia'),()=>service.respond(B,'accept')])await assert.rejects(action(),error=>error.code==='AUTH_REQUIRED');
  assert.equal(h.calls.length,0);
});
test('friends: responses from a previous owner are discarded',async()=>{
  const h=fixture(),service=h.create();let release;
  h.account.rpc=()=>new Promise(resolve=>{release=resolve;});
  const pending=service.list();await new Promise(setImmediate);
  h.state.userId=B;release({friends:[{id:A}],incoming:[],outgoing:[]});
  await assert.rejects(pending,error=>error.code==='ACCOUNT_CHANGED');
});
test('friends: backend cooldown and rate limits remain honest failures',async()=>{
  const h=fixture(),service=h.create();
  for(const code of ['COOLDOWN','RATE_LIMITED']){
    h.account.rpc=async()=>{throw Object.assign(new Error(code),{code});};
    await assert.rejects(service.request('bia'),error=>error.code===code);
  }
});

test('friends ui: exact search and explicit request actions render safely without ending a call',async t=>{
  const page=await harness.client(t,'friends'+Date.now(),true);
  await page.addScriptTag({path:require.resolve('../friends.js')});
  await page.evaluate(async()=>{
    window.__friendCalls=[];
    const profile={id:'22222222-2222-4222-8222-222222222222',username:'bia',displayName:'<img src=x onerror=alert(1)>',avatar:'cat',avatarPath:null};
    const account={getSnapshot:()=>({status:'authenticated',userId:'11111111-1111-4111-8111-111111111111'}),subscribe:listener=>{listener(account.getSnapshot());return()=>{};},rpc:async(name,args)=>{
      window.__friendCalls.push({name,args});
      if(name==='find_profile')return profile;
      if(name==='list_my_friends')return {friends:[],incoming:[{relationship_id:profile.id,profile}],outgoing:[]};
      return {status:'outgoing',relationship_id:profile.id};
    }};
    const container=document.createElement('section');container.id='friends-test';document.body.append(container);
    window.CamposFriends.mount({container,account});
  });
  await page.getByRole('button',{name:'Atualizar amigos',exact:true}).click();
  await page.getByRole('button',{name:'Aceitar pedido',exact:true}).waitFor();
  assert.equal(await page.locator('#friends-test img').count(),0,'Profile names are rendered as text, never HTML');
  await page.locator('#friends-test #friend-search').fill('@bia');
  await page.getByRole('button',{name:'Buscar usuário',exact:true}).click();
  await page.getByRole('button',{name:'Enviar pedido',exact:true}).click();
  await page.getByRole('button',{name:'Aceitar pedido',exact:true}).click();
  const calls=await page.evaluate(()=>window.__friendCalls);
  assert.ok(calls.some(call=>call.name==='request_friend' && call.args.target_username==='bia'));
  assert.ok(calls.some(call=>call.name==='respond_friend' && call.args.action==='accept'));
  assert.equal(await page.locator('#meeting').isVisible(),true);
});
