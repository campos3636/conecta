const {createClient} = require('@supabase/supabase-js');
const assert = require('node:assert/strict');

const IDS = {A:'11111111-1111-4111-8111-111111111111',B:'22222222-2222-4222-8222-222222222222',pending:'33333333-3333-4333-8333-333333333333'};
const CONFIG = {url:'https://calls-tests.supabase.co',publishableKey:'sb_publishable_calls_test_only'};
const authUser = (name,confirmed=true) => ({id:IDS[name],aud:'authenticated',role:'authenticated',email:name.toLowerCase()+'@calls.example.invalid',email_confirmed_at:confirmed ? '2026-11-28T12:00:00Z' : null,confirmed_at:confirmed ? '2026-11-28T12:00:00Z' : null,phone:'',app_metadata:{provider:'email',providers:['email']},user_metadata:{username:name === 'A' ? 'roger' : name === 'B' ? 'lucas' : 'pending'},identities:[],is_anonymous:false,created_at:'2026-11-28T12:00:00Z',updated_at:'2026-11-28T12:00:00Z'});
const tokenFor = name => [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),Buffer.from(JSON.stringify({sub:IDS[name],role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'test-signature-not-a-real-token'].join('.');
const sessionFor = name => ({access_token:tokenFor(name),refresh_token:'test-refresh-'+name,token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:authUser(name,name!=='pending')});
function createAccountHarness() {
  const memory = new Map(), calls = [], gates = [];
  const users = Object.fromEntries(Object.keys(IDS).map(name=>[name,authUser(name,name!=='pending')]));
  const profiles = Object.fromEntries(Object.keys(IDS).map(name=>[IDS[name],{id:IDS[name],username:users[name].user_metadata.username,display_name:name==='A'?'Roger':'Lucas',avatar:name==='A'?'fox':'panda',avatar_path:null}]));
  const preferences = {[IDS.A]:{theme:'purple',sounds_enabled:true,sound_volume:50},[IDS.B]:{theme:'blue',sounds_enabled:false,sound_volume:25}};
  const state = {failUser:false,rpcError:null,calls,profiles,preferences,users,loadOptions:[]};
  const storage = {getItem:key=>memory.get(key)||null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)};
  let client;
  const response = (data,status=200) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
  async function backendFetch(input,init) {
    const req = new Request(input,init), url = new URL(req.url);
    assert.equal(url.origin,CONFIG.url,'The account test must never contact another origin');
    const text = await req.text(), body = text ? JSON.parse(text) : null;
    let id;
    try { id = JSON.parse(Buffer.from((req.headers.get('authorization')||'').split('.')[1],'base64url')).sub; } catch {}
    const name = Object.keys(IDS).find(key=>IDS[key]===id), context = {path:url.pathname,query:Object.fromEntries(url.searchParams),method:req.method,body,owner:id||null,authorization:req.headers.get('authorization')};
    calls.push(context);
    const gate = gates.find(item=>!item.used && item.predicate(context));
    if (gate) { gate.used=true; gate.enter(context); await gate.promise; }
    if (url.pathname === '/auth/v1/user') {
      if (!name || state.failUser) return response({code:'session_expired',msg:'Expired test session'},401);
      return response(users[name]);
    }
    if (url.pathname === '/auth/v1/token') {
      const selected = Object.keys(users).find(key=>users[key].email===body.email);
      if (!selected || body.password !== 'Test-password-1!') return response({code:'invalid_credentials',msg:'Invalid test credentials'},400);
      return response(sessionFor(selected));
    }
    if (url.pathname === '/auth/v1/signup') return response({user:{...users.pending,user_metadata:body.data}});
    if (['/auth/v1/logout','/auth/v1/recover'].includes(url.pathname)) return response({});
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      if (state.rpcError) return response(state.rpcError,400);
      if (!id || !preferences[id]) return response({message:'AUTH_REQUIRED',code:'P0001'},403);
      if (url.pathname.endsWith('/save_my_preferences')) {
        const patch = body.patch, row = preferences[id];
        if (patch.theme !== undefined) row.theme=patch.theme;
        if (patch.soundsEnabled !== undefined) row.sounds_enabled=patch.soundsEnabled;
        if (patch.soundVolume !== undefined) row.sound_volume=patch.soundVolume;
        return response({theme:row.theme,soundsEnabled:row.sounds_enabled,soundVolume:row.sound_volume});
      }
      if (url.pathname.endsWith('/save_my_profile')) {
        const row=profiles[id],patch=body.patch;
        if (patch.username !== undefined) row.username=patch.username;
        if (patch.displayName !== undefined) row.display_name=patch.displayName;
        if (patch.avatar !== undefined) row.avatar=patch.avatar;
        if (patch.avatarPath !== undefined) row.avatar_path=patch.avatarPath;
        return response({id:row.id,username:row.username,displayName:row.display_name,avatar:row.avatar,avatarPath:row.avatar_path});
      }
    }
    if (url.pathname === '/rest/v1/profiles' || url.pathname === '/rest/v1/user_preferences') {
      const isProfile=url.pathname.endsWith('/profiles'), filter=isProfile?'id':'user_id';
      if (!id || url.searchParams.get(filter) !== 'eq.'+id) return response({code:'PGRST116',message:'No owner row'},406);
      return response(isProfile?profiles[id]:{user_id:id,...preferences[id]});
    }
    throw new Error('Unexpected account endpoint: '+url.pathname);
  }
  function ensureClient(options={storageKey:'campos-calls-auth-v1'}) {
    if (!client) client = createClient(CONFIG.url,CONFIG.publishableKey,{auth:{storage,storageKey:options.storageKey,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:backendFetch}});
    return client;
  }
  return {
    config:CONFIG,state,fetcher:backendFetch,
    loadClient:async (config,options) => { assert.deepEqual(config,CONFIG); state.loadOptions.push(options); return ensureClient(options); },
    seed:async name => { const result=await ensureClient().auth.setSession(sessionFor(name)); assert.equal(result.error,null); calls.length=0; },
    claimSession:async (claimed,actual) => { memory.set('campos-calls-auth-v1',JSON.stringify({...sessionFor(actual),user:users[claimed]})); },
    delayNext:predicate => {
      let enter,release;
      const entered = new Promise(resolve=>enter=resolve), promise=new Promise(resolve=>release=resolve);
      gates.push({predicate,enter,promise,release}); return {entered,release};
    },
    close:async () => { for (const gate of gates) { gate.enter(null); gate.release(); } client?.auth.stopAutoRefresh(); await client?.realtime.disconnect(); }
  };
}
module.exports = {createAccountHarness,IDS,CONFIG,tokenFor};
