const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {createCallHarness} = require('./helpers/calls.cjs');
const harness=createCallHarness();
before(async()=>{await harness.start();});
after(async()=>{await harness.stop();});
let identity = {};
try { identity = require('../call-identity.js'); } catch(error) { if(error.code !== 'MODULE_NOT_FOUND') throw error; }

const OWNER = '11111111-1111-4111-8111-111111111111';
const REF = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PROFILE = {id:OWNER,username:'ana',displayName:'Ana',avatar:'fox',avatarPath:null};
function fixture() {
  let now = 0, expiry = 0, binding = null;
  const timers = new Map(), calls = [];
  let sequence = 0;
  const state = {status:'authenticated',userId:OWNER};
  const account = {
    getSnapshot:()=>({...state}),
    async rpc(name,args,options) {
      calls.push({name,args,options});
      if (name === 'register_call_identity') {
        binding = args.peer_id; expiry = now + 600000;
        return {reference:REF,expires_at:new Date(expiry).toISOString()};
      }
      if (name === 'resolve_call_identity') return args.reference===REF && args.peer_id===binding && now<expiry ? {...PROFILE} : null;
      if (name === 'revoke_my_call_identity') { binding=null; return null; }
      throw new Error('Unexpected RPC');
    }
  };
  function create(options={}) {
    assert.equal(typeof identity.create,'function','CamposCallIdentity.create must exist');
    return identity.create({account,clock:()=>now,setInterval:(callback,delay)=>{const id=++sequence;timers.set(id,{callback,delay});return id;},clearInterval:id=>timers.delete(id),...options});
  }
  return {account,state,calls,timers,create,advance:async milliseconds=>{
    now+=milliseconds;
    for (const {callback,delay} of [...timers.values()]) if (milliseconds>=delay) await callback();
  }};
}

test('identity: binds reference to actual peer and renews every five minutes for late join',async()=>{
  const h=fixture(), client=h.create();
  assert.equal(await client.begin('actual-peer'),REF);
  assert.equal(h.timers.size,1);
  assert.equal([...h.timers.values()][0].delay,300000);
  assert.equal(await client.resolve(REF,'forged-peer'),null);
  assert.deepEqual(await client.resolve(REF,'actual-peer'),PROFILE);
  await h.advance(300000); await h.advance(300000); await h.advance(60000);
  assert.deepEqual(await client.resolve(REF,'actual-peer'),PROFILE,'Renewal keeps identity valid after eleven minutes');
  const renewals=h.calls.filter(call=>call.name==='register_call_identity');
  assert.equal(renewals.length,3);
  assert.equal(renewals[1].args.reference,REF);
  assert.equal(renewals[1].options.expectedUserId,OWNER);
  await client.end();
  assert.equal(h.timers.size,0);
  assert.equal(await client.resolve(REF,'actual-peer'),null);
  client.dispose();
});

test('identity: expired references and unverified packet claims never become profiles',async()=>{
  const h=fixture(),client=h.create();
  await client.begin('peer');
  h.timers.clear(); await h.advance(660000);
  assert.equal(await client.resolve(REF,'peer'),null);
  const count=h.calls.length;
  assert.equal(await client.resolve({user_id:OWNER,avatarPath:'https://evil.example/photo'},'peer'),null);
  assert.equal(h.calls.length,count,'Malformed references never reach the backend');
  await client.end();
});

test('identity: backend failure and guest status are safe null results with no session disruption',async()=>{
  const h=fixture(),client=h.create();
  h.state.status='guest';h.state.userId=null;
  assert.equal(await client.begin('peer'),null);
  assert.equal(h.calls.length,0);
  h.account.rpc=async()=>{throw new Error('offline');};
  assert.equal(await client.resolve(REF,'peer'),null);
  h.state.status='authenticated';h.state.userId=OWNER;
  assert.equal(await client.begin('peer'),null);
  assert.equal(h.timers.size,0);
  client.dispose();
});

test('identity: late resolution after leaving is discarded and dispose clears timers',async()=>{
  const h=fixture(),client=h.create();
  await client.begin('peer');
  const original=h.account.rpc;
  let release;
  h.account.rpc=(name,args,options)=>name==='resolve_call_identity' ? new Promise(resolve=>{release=resolve;}) : original(name,args,options);
  const pending=client.resolve(REF,'peer');
  await new Promise(setImmediate);
  await client.end();
  release(PROFILE);
  assert.equal(await pending,null);
  await client.begin('peer-again');
  client.dispose();
  assert.equal(h.timers.size,0);
});

test('identity: expired registration recovers with a new reference and republishes it',async()=>{
  const h=fixture(),updates=[],original=h.account.rpc;let registrations=0;
  const replacement='bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  h.account.rpc=async(name,args,options)=>{
    const result=await original(name,args,options);
    if(name==='register_call_identity' && ++registrations>1){assert.equal(args.reference,null);result.reference=replacement;}
    return result;
  };
  const client=h.create({onReference:(reference,peerId)=>updates.push({reference,peerId})});
  await client.begin('peer');await h.advance(660000);
  assert.deepEqual(updates,[{reference:replacement,peerId:'peer'}]);
  client.dispose();
});

test('identity room: an old host data callback cannot admit a peer into a new participation',async t=>{
  const page=await harness.client(t,'stalehost'+Date.now(),true);
  await page.evaluate(()=>{
    const callbacks={};
    handleHostConnection({peer:'stale-unadmitted',on:(event,callback)=>{callbacks[event]=callback;},send:()=>{},close:()=>{}});
    window.__staleHostData=callbacks.data;leave({reason:'cancelled'});
  });
  await page.locator('#join').click();await page.locator('#meeting').waitFor({state:'visible'});
  await page.evaluate(()=>window.__staleHostData({type:'join',mediaProtocol:CamposMediaLink.protocol,browserId:'stale-browser',name:'Stale',profile:{}}));
  assert.equal(await page.evaluate(()=>members.has('stale-unadmitted')),false);
  assert.equal(await page.locator('#count').textContent(),'1 / 10');
});

test('identity room: forged account claims never display verified names or photos',async t=>{
  const page=await harness.client(t,'identity'+Date.now(),true);
  const result=await page.evaluate(owner=>{
    setProfile(peer.id,{avatar:'fox',cameraOn:false,user_id:owner,username:'forged',avatarPath:owner+'/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp'});
    return {
      verified:typeof verifiedProfiles!=='undefined' && verifiedProfiles.has(peer.id),
      label:document.querySelector('.participant-tile .identity-status')?.textContent,
      photos:document.querySelectorAll('.participant-tile .profile-photo:not([hidden])').length,
      media:window.__mediaCalls
    };
  },OWNER);
  assert.equal(result.verified,false);
  assert.match(result.label || '',/convidado/i,'Unverified identity must be explicitly labeled');
  assert.equal(result.photos,0);
  assert.equal(result.media,0);
});

test('identity room: verified photo updates preserve the media track and late results cannot revive a departed member',async t=>{
  const page=await harness.client(t,'verified'+Date.now(),true);
  await page.evaluate(profile=>{
    window.__identityResolutions=[];
    window.__beforeTrack=localStream.getVideoTracks()[0];
    window.__beforeCalls=window.__mediaCalls;
    callIdentity={resolve:async(reference,actualPeerId)=>{window.__identityResolutions.push(actualPeerId);return profile;},end:async()=>{}};
    setProfile(peer.id,{avatar:'fox',cameraOn:false,reference:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'});
  },PROFILE);
  await page.waitForFunction(()=>document.querySelector('.identity-status')?.textContent.includes('@ana'));
  assert.equal(await page.evaluate(()=>localStream.getVideoTracks()[0]===window.__beforeTrack),true);
  assert.equal(await page.evaluate(()=>window.__mediaCalls===window.__beforeCalls),true);
  assert.equal(await page.evaluate(()=>window.__identityResolutions[0]===peer.id),true,'Resolver receives the actual peer ID');
  await page.evaluate(()=>{
    window.__finishIdentity=null;
    callIdentity.resolve=()=>new Promise(resolve=>{window.__finishIdentity=resolve;});
    setProfile(peer.id,{reference:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'});
    window.__departingId=peer.id;
    leave();
  });
  await page.evaluate(profile=>window.__finishIdentity(profile),PROFILE);
  assert.equal(await page.evaluate(()=>verifiedProfiles.size),0,'Late completion cannot restore a departed profile');
});
