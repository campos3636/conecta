const {test}=require('node:test');const assert=require('node:assert/strict');
const {create}=require('../social-calls.js');const {create:createBackgrounds}=require('../backgrounds.js');
function fixture(){
  const listeners=[],calls=[],timers=new Map();let id=0;
  const snapshot={status:'authenticated',userId:'owner'};
  const account={getSnapshot:()=>({...snapshot}),subscribe(callback){listeners.push(callback);callback({...snapshot});return()=>{};},async rpc(name,args,options){calls.push({name,args,options});return name==='list_social_calls'?{friends:[],actions:[],in_call:false}:'room';}};
  return {account,calls,snapshot,timers,service:()=>create({account,schedule:callback=>{timers.set(++id,callback);return id;},cancel:id=>timers.delete(id)}),switchOwner(value){snapshot.userId=value;for(const callback of listeners)callback({...snapshot});}};
}
test('social presence stops immediately on leave and a late heartbeat cannot revive it',async()=>{
  const h=fixture(),service=h.service();await new Promise(setImmediate);
  let release;const original=h.account.rpc;
  h.account.rpc=(name,args,options)=>name==='social_heartbeat'?new Promise(resolve=>{release=resolve;}):original(name,args,options);
  const pending=service.begin({reference:'ref',roomCode:'room',hosting:true});await new Promise(setImmediate);
  await service.end();release('room');assert.equal(await pending,false);
  assert.equal(h.timers.size,1,'Only the inbox refresh timer remains');
  service.dispose();assert.equal(h.timers.size,0);
});
test('social invitations bind every action to the authenticated owner',async()=>{
  const h=fixture(),service=h.service();await service.send('friend','invite');await service.respond('action',true);await service.join('action');
  for(const call of h.calls)assert.equal(call.options.expectedUserId,'owner');
  service.dispose();
});
test('background choices are owner-separated and rapid remote saves preserve final intent',async()=>{
  const h=fixture(),storage=new Map();const backgrounds=createBackgrounds({account:h.account,storage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}});
  const writes=[];h.account.rpc=async(name,args)=>{if(name==='save_my_background'){writes.push(args.background);return args.background;}return 'gamer';};
  const first=backgrounds.set('stars'),second=backgrounds.set('aurora');await Promise.all([first,second]);
  assert.deepEqual(writes,['stars','aurora']);assert.equal(backgrounds.get(),'aurora');
  h.snapshot.status='guest';h.switchOwner(null);assert.equal(backgrounds.get(),'gamer');
  await backgrounds.set('grid');assert.equal(storage.get('campos-background-guest-v1'),'grid');backgrounds.dispose();
});
