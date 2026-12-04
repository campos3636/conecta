(function(root,factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CamposAccount = api;
})(typeof globalThis === 'object' ? globalThis : this, function(root) {
  const STORAGE_KEY = 'campos-calls-auth-v1';
  const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
  const THEMES = ['green','purple','blue','cyan','teal','yellow','orange','red','pink','gray'];
  const AVATARS = ['gamepad','headset','fox','cat','robot','rocket','ghost','panda'];
  const RPCS = ['save_my_profile','save_my_preferences','find_profile','register_call_identity','resolve_call_identity','revoke_my_call_identity','list_my_friends','request_friend','respond_friend','get_my_background','save_my_background','social_heartbeat','social_admit_member','social_remove_member','social_leave','social_send','social_respond','social_join','social_consume_ticket','social_guest_control','list_social_calls'];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const AVATAR_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$/;
  const AVATAR_TYPES = ['image/jpeg','image/png','image/webp'];
  const AVATAR_BUCKET = 'calls-avatars';
  const AVATAR_MAX_BYTES = 256 * 1024;
  const SAFE_CODES = ['DISPOSED','NOT_CONFIGURED','ACCOUNT_CHANGED','AUTH_REQUIRED','INVALID_PROFILE','INVALID_USERNAME','INVALID_PREFERENCES','INVALID_AVATAR','BAD_RESPONSE','RATE_LIMITED','COOLDOWN','INVALID_ACTION','USERNAME_TAKEN','INVALID_CREDENTIALS','CONFIRM_EMAIL','WEAK_PASSWORD','REQUEST_FAILED'];
  let sdkPromise;
  function failure(code) { const error = new Error(code); error.code=code; return error; }
  function safeError(error) {
    const authCodes = {invalid_credentials:'INVALID_CREDENTIALS',email_not_confirmed:'CONFIRM_EMAIL',weak_password:'WEAK_PASSWORD',over_request_rate_limit:'RATE_LIMITED',over_email_send_rate_limit:'RATE_LIMITED','23505':'USERNAME_TAKEN'};
    return failure(SAFE_CODES.includes(error?.code) ? error.code : SAFE_CODES.includes(error?.message) ? error.message : authCodes[error?.code] || 'REQUEST_FAILED');
  }
  function configuration(value) {
    try {
      if (typeof value?.url !== 'string' || typeof value?.publishableKey !== 'string') return null;
      const url = new URL(value.url), key=value.publishableKey;
      const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname) && ['127.0.0.1','localhost','[::1]'].includes(new URL(root.location?.href || 'https://invalid.example').hostname);
      if ((!local && (url.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname))) || (local && !['http:','https:'].includes(url.protocol)) || url.username || url.password || url.search || url.hash || url.pathname !== '/' || key.length>4096) return null;
      let publicKey = /^sb_publishable_[a-z0-9_-]{8,}$/i.test(key);
      if (!publicKey && key.split('.').length===3) {
        const encoded = key.split('.')[1].replaceAll('-','+').replaceAll('_','/');
        publicKey = JSON.parse(root.atob(encoded)).role === 'anon';
      }
      return publicKey ? {url:url.origin,publishableKey:key} : null;
    } catch { return null; }
  }
  function callbackURL(recovery=false) {
    const url = new URL('login.html',root.location?.href || 'http://localhost:8000/');
    if (recovery) url.searchParams.set('account','recovery');
    return url.href;
  }
  function loadClient(config,{storageKey}) {
    if (!sdkPromise) sdkPromise = new Promise((resolve,reject) => {
      if (root.supabase?.createClient) { resolve(root.supabase); return; }
      if (!root.document) { reject(failure('REQUEST_FAILED')); return; }
      const script = root.document.createElement('script'); script.src=SDK_URL; script.async=true;
      const timer = setTimeout(()=>{script.remove();reject(failure('REQUEST_FAILED'));},4000);
      script.onload = ()=>{clearTimeout(timer);root.supabase?.createClient ? resolve(root.supabase) : reject(failure('REQUEST_FAILED'));};
      script.onerror = ()=>{clearTimeout(timer);script.remove();reject(failure('REQUEST_FAILED'));};
      root.document.head.append(script);
    }).catch(error=>{sdkPromise=null;throw error;});
    return sdkPromise.then(sdk=>sdk.createClient(config.url,config.publishableKey,{auth:{storageKey,flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}));
  }
  function publicProfile(row) {
    const profile = {id:row?.id,username:row?.username,displayName:row?.displayName ?? row?.display_name,avatar:row?.avatar,avatarPath:row?.avatarPath ?? row?.avatar_path ?? null};
    if (!UUID.test(profile.id) || typeof profile.username !== 'string' || !/^[a-z0-9_]{3,24}$/.test(profile.username) || typeof profile.displayName !== 'string' || [...profile.displayName].length<1 || [...profile.displayName].length>30 || !AVATARS.includes(profile.avatar) || (profile.avatarPath !== null && (typeof profile.avatarPath !== 'string' || profile.avatarPath.length>128))) throw failure('BAD_RESPONSE');
    return profile;
  }
  function preferences(row) {
    const value = {theme:row?.theme,soundsEnabled:row?.soundsEnabled ?? row?.sounds_enabled,soundVolume:row?.soundVolume ?? row?.sound_volume};
    if (!THEMES.includes(value.theme) || typeof value.soundsEnabled !== 'boolean' || !Number.isInteger(value.soundVolume) || value.soundVolume<0 || value.soundVolume>100) throw failure('BAD_RESPONSE');
    return value;
  }
  function createService({config={},loadClient:clientFactory=loadClient,fetcher=(...args)=>root.fetch(...args)}={}) {
    const settings = configuration(config), listeners=new Set();
    let snapshot = {status:settings?'loading':'unconfigured',userId:null,profile:null,preferences:null};
    let client,clientPromise,startPromise,subscription,disposed=false,generation=0,authBusy=0,readingInitialSession=false;
    const authTimers = new Set();
    const clone = value=>JSON.parse(JSON.stringify(value));
    const getSnapshot = ()=>clone(snapshot);
    function publish(next) {
      snapshot=next;
      for (const listener of listeners) { try { listener(getSnapshot()); } catch { /* A view must not invalidate an authenticated session. */ } }
    }
    function clear(status) { publish({status,userId:null,profile:null,preferences:null}); }
    function alive() { if (disposed) throw failure('DISPOSED'); if (!settings) throw failure('NOT_CONFIGURED'); }
    function guard(version) { if (disposed) throw failure('DISPOSED'); if (version !== generation) throw failure('ACCOUNT_CHANGED'); }
    function readonly() { publish({...snapshot,status:snapshot.userId?'reauth-required':'error'}); }
    function checked(result) { if (result?.error) throw safeError(result.error); return result?.data; }
    function timed(builder,token) { return builder.setHeader('Authorization','Bearer '+token).abortSignal(AbortSignal.timeout(8000)); }
    function onAuth(event,session) {
      if (disposed || authBusy || readingInitialSession || ['INITIAL_SESSION','TOKEN_REFRESHED','USER_UPDATED'].includes(event)) return;
      const version=++generation;
      if (event === 'SIGNED_OUT') { snapshot.userId ? readonly() : clear('guest'); return; }
      clear('loading');
      const timer=setTimeout(()=>{
        authTimers.delete(timer);
        if (disposed || generation!==version) return;
        validate(session,version).catch(error=>{if (!disposed && version===generation) readonly();});
      },0);
      authTimers.add(timer);
    }
    async function ensureClient() {
      alive();
      if (client) return client;
      if (!clientPromise) clientPromise=Promise.resolve().then(()=>clientFactory(settings,{storageKey:STORAGE_KEY,redirectUrl:callbackURL()})).then(value=>{
        alive();
        if (!value?.auth || !value.from || !value.rpc || !value.storage) throw failure('BAD_RESPONSE');
        client=value;
        subscription=value.auth.onAuthStateChange(onAuth).data.subscription;
        return value;
      }).catch(error=>{clientPromise=null;throw safeError(error);});
      return clientPromise;
    }
    async function validate(session,version) {
      guard(version);
      if (!session?.access_token) { snapshot.userId ? readonly() : clear('guest'); return getSnapshot(); }
      const verified=checked(await client.auth.getUser(session.access_token)); guard(version);
      const user=verified?.user;
      if (!user || !UUID.test(user.id)) throw failure('AUTH_REQUIRED');
      if (!user.email_confirmed_at) { clear('confirmation-required'); return getSnapshot(); }
      const [profileResult,preferenceResult]=await Promise.all([
        timed(client.from('profiles').select('id,username,display_name,avatar,avatar_path').eq('id',user.id).single(),session.access_token),
        timed(client.from('user_preferences').select('theme,sounds_enabled,sound_volume').eq('user_id',user.id).single(),session.access_token)
      ]);
      guard(version);
      const profile=publicProfile(checked(profileResult)),values=preferences(checked(preferenceResult));
      if (profile.id!==user.id) throw failure('BAD_RESPONSE');
      publish({status:'authenticated',userId:user.id,profile,preferences:values});
      return getSnapshot();
    }
    async function start() {
      if (disposed) return getSnapshot();
      if (!settings) { clear('unconfigured'); return getSnapshot(); }
      if (startPromise) return startPromise;
      const version=++generation;
      readingInitialSession=true;
      publish({...snapshot,status:'loading'});
      startPromise=(async()=>{
        try {
          await ensureClient(); guard(version);
          const data=checked(await client.auth.getSession()); readingInitialSession=false; guard(version);
          return await validate(data?.session,version);
        } catch (error) {
          if (!disposed && generation===version) readonly();
          return getSnapshot();
        } finally { readingInitialSession=false;startPromise=null; }
      })();
      return startPromise;
    }
    async function access(expectedUserId) {
      alive();
      if (snapshot.status!=='authenticated' || !snapshot.userId) throw failure('AUTH_REQUIRED');
      if (expectedUserId && expectedUserId!==snapshot.userId) throw failure('ACCOUNT_CHANGED');
      const version=generation,id=snapshot.userId;
      const session=checked(await client.auth.getSession())?.session; guard(version);
      if (!session?.access_token) { readonly(); throw failure('AUTH_REQUIRED'); }
      let verified;
      try { verified=checked(await client.auth.getUser(session.access_token))?.user; }
      catch (error) { guard(version); readonly(); throw failure('AUTH_REQUIRED'); }
      guard(version);
      if (!verified?.email_confirmed_at || verified.id!==id) { readonly(); throw failure('AUTH_REQUIRED'); }
      return {version,id,token:session.access_token};
    }
    async function rpc(name,args={},options={}) {
      alive();
      if (!RPCS.includes(name)) throw failure('INVALID_ACTION');
      await ensureClient();
      const publicLookup=['resolve_call_identity','social_guest_control','social_consume_ticket'].includes(name);
      const bound=publicLookup && snapshot.status!=='authenticated' ? null : await access(options.expectedUserId);
      const version=bound?.version ?? generation;
      try {
        let request=client.rpc(name,args).abortSignal(AbortSignal.timeout(8000));
        if (bound) request=request.setHeader('Authorization','Bearer '+bound.token);
        const data=checked(await request); guard(version);
        return data;
      } catch (error) { guard(version); throw safeError(error); }
    }
    async function authAction(action) {
      alive(); await ensureClient();
      const version=++generation; authBusy++;
      clear('loading');
      try { return await action(version); }
      catch(error) { if(!disposed && generation===version) clear('guest'); throw safeError(error); }
      finally { authBusy--; }
    }
    function signupValues(value) {
      const username=typeof value?.username==='string'?value.username.trim().toLowerCase():'',displayName=typeof value?.displayName==='string'?value.displayName.trim():'';
      if (!/^[a-z0-9_]{3,24}$/.test(username) || !displayName || [...displayName].length>30 || typeof value.email!=='string' || value.email.trim().length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim()) || typeof value.password!=='string' || value.password.length<8 || value.password.length>1024) throw failure('INVALID_PROFILE');
      return {username,displayName,email:value.email.trim(),password:value.password};
    }
    const service = {
      start,getSnapshot,
      subscribe(listener) { listeners.add(listener);listener(getSnapshot());return ()=>listeners.delete(listener); },
      async signUp(value) {
        const input=signupValues(value);
        return authAction(async version=>{
          const data=checked(await client.auth.signUp({email:input.email,password:input.password,options:{data:{username:input.username,display_name:input.displayName},emailRedirectTo:callbackURL()}})); guard(version);
          if (!data?.session) { clear('confirmation-required'); return {confirmationRequired:true}; }
          await validate(data.session,version); return {confirmationRequired:snapshot.status!=='authenticated'};
        });
      },
      async signIn({email,password}={}) {
        if (typeof email!=='string' || typeof password!=='string' || !email.trim() || !password) throw failure('INVALID_CREDENTIALS');
        return authAction(async version=>{
          const data=checked(await client.auth.signInWithPassword({email:email.trim(),password})); guard(version);
          return validate(data?.session,version);
        });
      },
      async requestPasswordReset(email) {
        alive(); if (typeof email!=='string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length>254) throw failure('INVALID_PROFILE');
        await ensureClient();
        try { checked(await client.auth.resetPasswordForEmail(email.trim(),{redirectTo:callbackURL(true)})); return {sent:true}; }
        catch(error) { throw safeError(error); }
      },
      async finishPasswordReset(password) {
        if (typeof password!=='string' || password.length<8 || password.length>1024) throw failure('WEAK_PASSWORD');
        const bound=await access();
        try {
          const response=await fetcher(settings.url+'/auth/v1/user',{method:'PUT',headers:{apikey:settings.publishableKey,Authorization:'Bearer '+bound.token,'Content-Type':'application/json'},body:JSON.stringify({password}),signal:AbortSignal.timeout(8000)});
          const data=await response.json(); guard(bound.version);
          if (!response.ok) throw safeError(data);
          if (data?.id!==bound.id) throw failure('BAD_RESPONSE');
          return {updated:true};
        } catch(error) { guard(bound.version); throw safeError(error); }
      },
      async signOut() {
        alive(); await ensureClient();
        const version=++generation;authBusy++;
        try {
          const result=await client.auth.signOut({scope:'local'}); guard(version);
          if (result.error) {
            const session=checked(await client.auth.getSession())?.session; guard(version);
            if (session) throw safeError(result.error);
          }
          clear('guest'); return {signedOut:true};
        } catch(error) { if (!disposed && generation===version) readonly(); throw safeError(error); }
        finally {authBusy--;}
      },
      async saveProfile(patch,{expectedUserId}={}) {
        const version=generation;
        const profile=publicProfile(await rpc('save_my_profile',{patch},{expectedUserId}));guard(version);
        if (profile.id!==snapshot.userId) throw failure('BAD_RESPONSE');
        publish({...snapshot,profile});return clone(profile);
      },
      async savePreferences(patch,{expectedUserId}={}) {
        const version=generation;
        const values=preferences(await rpc('save_my_preferences',{patch},{expectedUserId}));guard(version);
        publish({...snapshot,preferences:values});return clone(values);
      },
      async uploadAvatar(path,blob,{expectedUserId}={}) {
        const bound = await access(expectedUserId);
        if (typeof path !== 'string' || !AVATAR_PATH.test(path) || !path.startsWith(bound.id+'/') || !blob || !AVATAR_TYPES.includes(blob.type) || !blob.size || blob.size>AVATAR_MAX_BYTES) throw failure('INVALID_AVATAR');
        const extension = {'image/webp':'.webp','image/png':'.png','image/jpeg':'.jpg'}[blob.type];
        if (!path.endsWith(extension)) throw failure('INVALID_AVATAR');
        try {
          const response = await fetcher(settings.url+'/storage/v1/object/'+AVATAR_BUCKET+'/'+path,{method:'POST',headers:{apikey:settings.publishableKey,Authorization:'Bearer '+bound.token,'Content-Type':blob.type,'x-upsert':'false'},body:blob,signal:AbortSignal.timeout(8000)});
          guard(bound.version);
          if (!response.ok) throw failure('REQUEST_FAILED');
          return path;
        } catch(error) { guard(bound.version); throw safeError(error); }
      },
      async deleteAvatar(path,{expectedUserId}={}) {
        const bound = await access(expectedUserId);
        if (typeof path !== 'string' || !AVATAR_PATH.test(path) || !path.startsWith(bound.id+'/')) throw failure('INVALID_AVATAR');
        try {
          const response = await fetcher(settings.url+'/storage/v1/object/'+AVATAR_BUCKET,{method:'DELETE',headers:{apikey:settings.publishableKey,Authorization:'Bearer '+bound.token,'Content-Type':'application/json'},body:JSON.stringify({prefixes:[path]}),signal:AbortSignal.timeout(8000)});
          guard(bound.version);
          if (!response.ok) throw failure('REQUEST_FAILED');
          return true;
        } catch(error) { guard(bound.version); throw safeError(error); }
      },
      rpc,
      dispose() {
        if(disposed)return;disposed=true;generation++;
        subscription?.unsubscribe();for(const timer of authTimers)clearTimeout(timer);authTimers.clear();
        client?.auth.stopAutoRefresh();listeners.clear();snapshot={status:'guest',userId:null,profile:null,preferences:null};
      }
    };
    return service;
  }
  return {createService,publicProfile};
});
