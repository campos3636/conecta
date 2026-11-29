const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');

function localConfiguration(env = process.env) {
  const config = env.CAMPOS_TEST_STATUS_FILE ? JSON.parse(fs.readFileSync(env.CAMPOS_TEST_STATUS_FILE,'utf8')) : {};
  const url = new URL(env.CAMPOS_TEST_SUPABASE_URL || config.API_URL || 'http://127.0.0.1:54321');
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname), 'Backend tests refuse non-loopback addresses');
  assert.equal(url.protocol,'http:', 'Only the ephemeral local HTTP stack is allowed');
  assert.equal(url.username + url.password + url.search + url.hash, '', 'Unexpected test URL credentials/query');
  const publicKey = env.CAMPOS_TEST_PUBLIC_KEY || config.ANON_KEY || config.PUBLISHABLE_KEY;
  const adminKey = env.CAMPOS_TEST_ADMIN_KEY || config.SERVICE_ROLE_KEY || config.SECRET_KEY;
  assert.ok(publicKey && adminKey, 'Local stack keys must be supplied explicitly');
  return {url:url.origin,publicKey,adminKey,jwtSecret:config.JWT_SECRET};
}

async function createBackendFixture() {
  const config = localConfiguration(), created = [];
  async function request(route,{token=config.adminKey,key=config.publicKey,method='GET',body,headers={}} = {}) {
    const response = await fetch(config.url+route,{method,headers:{apikey:key,Authorization:'Bearer '+token,...(body === undefined ? {} : {'Content-Type':'application/json'}),...headers},body:body === undefined ? undefined : JSON.stringify(body),signal:AbortSignal.timeout(15000)});
    const text = await response.text();
    return {ok:response.ok,status:response.status,body:text ? JSON.parse(text) : null};
  }
  async function signup({username,displayName='Test user',confirmed=true}) {
    const email = crypto.randomUUID()+'@calls.example.invalid', password = crypto.randomUUID()+'Aa1!';
    const result = await request('/auth/v1/admin/users',{method:'POST',body:{email,password,email_confirm:confirmed,user_metadata:{username,display_name:displayName}}});
    const userId = result.body?.id;
    if (userId) created.push(userId);
    return {...result,userId,email,password};
  }
  function actor(token,id) {
    return {
      id,token,
      request:(route,options={}) => request(route,{...options,token}),
      rpc:async (name,args={}) => request('/rest/v1/rpc/'+name,{method:'POST',body:args,token}),
      readPreferences:async userId => {
        const result = await request('/rest/v1/user_preferences?user_id=eq.'+userId,{token});
        assert.ok(result.ok, 'Preference table must exist and permit an owner-scoped query');
        return result.body[0] || null;
      },
      patchPreferences:async patch => {
        const result = await request('/rest/v1/rpc/save_my_preferences',{method:'POST',body:{patch},token});
        assert.ok(result.ok,'Preference RPC must accept a valid patch');
        return result.body;
      }
    };
  }
  async function user(prefix,confirmed=true) {
    const username = prefix+'_'+crypto.randomUUID().slice(0,8);
    const result = await signup({username,displayName:prefix,confirmed});
    assert.ok(result.ok && result.userId,'Local test account creation failed');
    if (!confirmed) {
      assert.ok(config.jwtSecret,'Pending-user policy test needs the local JWT secret');
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const value = encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:result.userId,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+600});
      const token = value+'.'+crypto.createHmac('sha256',config.jwtSecret).update(value).digest('base64url');
      return {...actor(token,result.userId),username};
    }
    const login = await request('/auth/v1/token?grant_type=password',{method:'POST',token:config.publicKey,body:{email:result.email,password:result.password}});
    assert.ok(login.ok && login.body?.access_token,'Local test login failed');
    return {...actor(login.body.access_token,result.userId),username};
  }
  try {
    const A = await user('owner'), B = await user('other'), C = await user('third');
    return {
      A,B,C,anonymous:actor(config.publicKey,null),signup,user,request,
      countCanonicalPairs:async (a,b) => {
        const result = await request('/rest/v1/friendships?or=(and(user_low.eq.'+a+',user_high.eq.'+b+'),and(user_low.eq.'+b+',user_high.eq.'+a+'))');
        assert.ok(result.ok); return result.body.length;
      },
      cleanup:async () => { for (const id of created) await request('/auth/v1/admin/users/'+id,{method:'DELETE'}); }
    };
  } catch (error) {
    for (const id of created) await request('/auth/v1/admin/users/'+id,{method:'DELETE'});
    throw error;
  }
}
module.exports = {localConfiguration,createBackendFixture};
