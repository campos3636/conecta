const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {createBackendFixture,localConfiguration} = require('../helpers/backend.cjs');
let db;
before(async () => { db = await createBackendFixture(); });
after(async () => { await db?.cleanup(); });

test('database creates defaults and keeps preferences private to their owner', async () => {
  const own = await db.A.readPreferences(db.A.id);
  assert.ok(own,'Signup must create the own preferences row');
  assert.equal(own.theme,'green'); assert.equal(own.sounds_enabled,true); assert.equal(own.sound_volume,50);
  assert.equal(await db.B.readPreferences(db.A.id),null);
  const anonymous = await db.anonymous.request('/rest/v1/user_preferences');
  assert.ok(!anonymous.ok || anonymous.body.length === 0,'Anonymous cannot enumerate preferences');
  assert.deepEqual(await db.A.patchPreferences({theme:'purple'}),{theme:'purple',soundsEnabled:true,soundVolume:50});
  const before = await db.A.readPreferences(db.A.id);
  const forged = await db.B.rpc('save_my_preferences',{patch:{user_id:db.A.id,theme:'red'}});
  assert.equal(forged.ok,false);
  assert.deepEqual(await db.A.readPreferences(db.A.id),before);
});
test('database rejects invalid preferences and arbitrary JSON fields', async () => {
  for (const patch of [{theme:'missing'},{soundVolume:-1},{soundVolume:101},{soundVolume:5.5},{soundsEnabled:'yes'},{theme:null},{password:'not-a-column'}]) {
    assert.equal((await db.A.rpc('save_my_preferences',{patch})).ok,false);
  }
  assert.deepEqual(await db.A.patchPreferences({soundsEnabled:false,soundVolume:0}),{theme:'purple',soundsEnabled:false,soundVolume:0});
});
test('database reserves case-insensitive usernames atomically at signup', async () => {
  const username = 'race_'+crypto.randomUUID().slice(0,8);
  const results = await Promise.all([db.signup({username}),db.signup({username:username.toUpperCase()})]);
  assert.equal(results.filter(result=>result.ok).length,1);
  for (const invalid of ['ab','a'.repeat(25),'has space','áccent','<script>']) assert.equal((await db.signup({username:invalid})).ok,false);
});
test('database public lookup is exact and excludes preferences and email', async () => {
  const lookup = await db.A.rpc('find_profile',{username:db.B.username});
  assert.equal(lookup.ok,true); assert.equal(lookup.body.id,db.B.id);
  assert.deepEqual(Object.keys(lookup.body).sort(),['avatar','avatarPath','displayName','id','username']);
  assert.equal((await db.A.rpc('find_profile',{username:db.B.username.slice(0,3)})).body,null);
  assert.equal((await db.anonymous.rpc('find_profile',{username:db.B.username})).ok,false);
  const enumeration = await db.B.request('/rest/v1/profiles');
  assert.equal(enumeration.ok,true); assert.equal(enumeration.body.length,1); assert.equal(enumeration.body[0].id,db.B.id);
});
test('database does not trust an authenticated claim for an unconfirmed account', async () => {
  const pending = await db.user('pending',false);
  assert.equal((await pending.rpc('save_my_preferences',{patch:{theme:'pink'}})).ok,false);
  assert.equal((await pending.rpc('find_profile',{username:db.A.username})).ok,false);
  assert.equal((await db.A.rpc('find_profile',{username:pending.username})).body,null);
});
test('database allows safe profile edits and denies direct writes or extra fields', async () => {
  const renamed = await db.A.rpc('save_my_profile',{patch:{displayName:'Roger',avatar:'fox'}});
  assert.equal(renamed.ok,true); assert.equal(renamed.body.displayName,'Roger'); assert.equal(renamed.body.avatar,'fox');
  assert.equal((await db.A.rpc('save_my_profile',{patch:{displayName:'a'.repeat(31)}})).ok,false);
  assert.equal((await db.A.rpc('save_my_profile',{patch:{id:db.B.id,displayName:'Forged'}})).ok,false);
  assert.equal((await db.A.rpc('save_my_profile',{patch:{username:db.B.username}})).ok,false);
  assert.equal((await db.A.request('/rest/v1/profiles?id=eq.'+db.A.id,{method:'PATCH',body:{display_name:'Direct write'}})).ok,false);
});
test('database limits exact username searches on the server', async () => {
  const limited = await db.user('limited');
  for (let i=0;i<30;i++) assert.equal((await limited.rpc('find_profile',{username:db.B.username})).ok,true);
  const rejected = await limited.rpc('find_profile',{username:db.B.username});
  assert.equal(rejected.ok,false); assert.equal(rejected.body.message,'RATE_LIMITED');
});

test('avatar storage enforces owner writes, immutable objects and private listing', async () => {
  const config = localConfiguration();
  const path = db.A.id + '/' + crypto.randomUUID() + '.png';
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  async function upload(actor,name,body=bytes,type='image/png',method='POST') {
    return fetch(config.url+'/storage/v1/object/calls-avatars/'+name,{method,headers:{apikey:config.publicKey,Authorization:'Bearer '+actor.token,'Content-Type':type,'x-upsert':'false'},body,signal:AbortSignal.timeout(15000)});
  }
  assert.equal((await upload(db.B,path)).ok,false,'B cannot write A folder');
  assert.equal((await upload(db.anonymous,path)).ok,false);
  assert.equal((await upload(db.A,path)).ok,true,'Owner upload succeeds');
  assert.equal((await upload(db.A,path)).ok,false,'Existing objects cannot be overwritten');
  assert.equal((await upload(db.A,path,bytes,'image/png','PUT')).ok,false);
  assert.equal((await upload(db.A,db.A.id+'/'+crypto.randomUUID()+'.png',Buffer.alloc(262145))).ok,false);
  assert.equal((await upload(db.A,db.A.id+'/'+crypto.randomUUID()+'.svg',Buffer.from('<svg/>'),'image/svg+xml')).ok,false);
  const known = await fetch(config.url+'/storage/v1/object/public/calls-avatars/'+path);
  assert.equal(known.ok,true,'Known public URL works without authentication');
  assert.deepEqual(Buffer.from(await known.arrayBuffer()),bytes);
  for (const actor of [db.anonymous,db.A,db.B]) {
    const list = await actor.request('/storage/v1/object/list/calls-avatars',{method:'POST',body:{prefix:db.A.id,limit:100}});
    assert.ok(!list.ok || list.body.length===0,'No enumeration of photos');
  }
  assert.equal((await db.A.rpc('save_my_profile',{patch:{avatarPath:path}})).ok,true);
  assert.equal((await db.B.rpc('save_my_profile',{patch:{avatarPath:path}})).ok,false,'Cannot claim another owner photo');
  assert.equal((await db.A.rpc('save_my_profile',{patch:{avatarPath:db.A.id+'/'+crypto.randomUUID()+'.png'}})).ok,false,'Object must exist');
  assert.equal((await db.A.rpc('save_my_profile',{patch:{avatarPath:'https://evil.example/photo.png'}})).ok,false);
  await db.B.request('/storage/v1/object/calls-avatars',{method:'DELETE',body:{prefixes:[path]}});
  assert.equal((await fetch(config.url+'/storage/v1/object/public/calls-avatars/'+path)).ok,true,'Another owner cannot delete');
  assert.equal((await db.A.rpc('save_my_profile',{patch:{avatarPath:null}})).ok,true);
  const removed = await db.A.request('/storage/v1/object/calls-avatars',{method:'DELETE',body:{prefixes:[path]}});
  assert.equal(removed.ok,true);
  assert.ok(Array.isArray(removed.body) && removed.body.some(object=>object.name===path),'Delete must return the removed object, not an empty success');
  assert.equal((await fetch(config.url+'/storage/v1/object/public/calls-avatars/'+path)).ok,false);
});

test('call identity is private, peer-bound, renewable only by its owner and revocable', async () => {
  const peer='identity-'+crypto.randomUUID();
  const registered=await db.A.rpc('register_call_identity',{peer_id:peer});
  assert.equal(registered.ok,true);
  const reference=registered.body.reference;
  assert.match(reference,/^[0-9a-f-]{36}$/);
  const ttl=Date.parse(registered.body.expires_at)-Date.now();
  assert.ok(ttl>540000 && ttl<=610000);
  const resolved=await db.anonymous.rpc('resolve_call_identity',{reference,peer_id:peer});
  assert.equal(resolved.ok,true);assert.equal(resolved.body.id,db.A.id);
  assert.deepEqual(Object.keys(resolved.body).sort(),['avatar','avatarPath','displayName','id','username']);
  assert.equal((await db.anonymous.rpc('resolve_call_identity',{reference,peer_id:'forged-peer'})).body,null);
  assert.equal((await db.B.rpc('register_call_identity',{peer_id:peer,reference})).ok,false);
  assert.equal((await db.A.rpc('register_call_identity',{peer_id:'different-peer',reference})).ok,false);
  const renewed=await db.A.rpc('register_call_identity',{peer_id:peer,reference});
  assert.equal(renewed.ok,true);assert.equal(renewed.body.reference,reference);
  assert.equal((await db.anonymous.rpc('register_call_identity',{peer_id:peer})).ok,false);
  assert.equal((await db.A.rpc('register_call_identity',{peer_id:'x'.repeat(201)})).ok,false);
  await db.B.rpc('revoke_my_call_identity',{reference});
  assert.equal((await db.anonymous.rpc('resolve_call_identity',{reference,peer_id:peer})).body.id,db.A.id,'Other users cannot revoke binding');
  assert.equal((await db.A.rpc('revoke_my_call_identity',{reference})).ok,true);
  assert.equal((await db.anonymous.rpc('resolve_call_identity',{reference,peer_id:peer})).body,null);
  for (const actor of [db.anonymous,db.A,db.B]) {
    const list=await actor.request('/rest/v1/call_identities');
    assert.ok(!list.ok || list.body.length===0,'No binding enumeration');
  }
});

test('friend requests are canonical, private and require explicit recipient acceptance',async()=>{
  assert.equal((await db.A.rpc('request_friend',{target_username:db.A.username})).ok,false);
  const crossed=await Promise.all([
    db.A.rpc('request_friend',{target_username:db.B.username}),
    db.B.rpc('request_friend',{target_username:db.A.username})
  ]);
  assert.ok(crossed.every(result=>result.ok));
  assert.equal(await db.countCanonicalPairs(db.A.id,db.B.id),1);
  assert.deepEqual(crossed.map(result=>result.body.status).sort(),['incoming','outgoing']);
  const relation=crossed[0].body.relationship_id;
  const listA=await db.A.rpc('list_my_friends');
  assert.equal(listA.ok,true);assert.equal(listA.body.friends.length,0);
  const sender=listA.body.outgoing.length?db.A:db.B;
  const recipient=sender===db.A?db.B:db.A;
  assert.equal((await db.C.rpc('respond_friend',{relationship_id:relation,action:'accept'})).ok,false);
  assert.equal((await sender.rpc('respond_friend',{relationship_id:relation,action:'accept'})).ok,false);
  const third=await db.C.request('/rest/v1/friendships');
  assert.ok(!third.ok || third.body.length===0);
  assert.equal((await db.anonymous.rpc('list_my_friends')).ok,false);
  assert.equal((await db.A.request('/rest/v1/friendships',{method:'POST',body:{user_low:db.A.id,user_high:db.B.id,status:'accepted'}})).ok,false);
  assert.equal((await recipient.rpc('respond_friend',{relationship_id:relation,action:'accept'})).ok,true);
  assert.equal((await db.A.rpc('list_my_friends')).body.friends.length,1);
  assert.equal((await db.B.rpc('list_my_friends')).body.friends.length,1);
  assert.equal((await db.C.rpc('respond_friend',{relationship_id:relation,action:'remove'})).ok,false);
  assert.equal((await sender.rpc('respond_friend',{relationship_id:relation,action:'remove'})).ok,true);
  assert.equal((await db.A.rpc('list_my_friends')).body.friends.length,0);
});

test('friend decline and cancellation enforce a twenty-four-hour cooldown without exposing history',async()=>{
  for(const action of ['decline','cancel']){
    const target=await db.user('cooldown');
    const request=await db.A.rpc('request_friend',{target_username:target.username});
    assert.equal(request.ok,true);
    const actor=action==='decline'?target:db.A;
    assert.equal((await actor.rpc('respond_friend',{relationship_id:request.body.relationship_id,action})).ok,true);
    const retry=await db.A.rpc('request_friend',{target_username:target.username});
    assert.equal(retry.ok,false);assert.equal(retry.body.message,'COOLDOWN');
    assert.equal((await target.rpc('list_my_friends')).body.incoming.length,0);
  }
});

test('friend server rate limit and concurrent responses preserve a single legal relationship',async()=>{
  const sender=await db.user('friendlimit'),recipient=await db.user('friendtarget');
  const first=await sender.rpc('request_friend',{target_username:recipient.username});
  assert.equal(first.ok,true);
  for(let i=1;i<20;i++)assert.equal((await sender.rpc('request_friend',{target_username:recipient.username})).ok,true);
  const limited=await sender.rpc('request_friend',{target_username:recipient.username});
  assert.equal(limited.ok,false);assert.equal(limited.body.message,'RATE_LIMITED');
  const id=first.body.relationship_id;
  const results=await Promise.all([
    recipient.rpc('respond_friend',{relationship_id:id,action:'accept'}),
    sender.rpc('respond_friend',{relationship_id:id,action:'cancel'})
  ]);
  assert.equal(results.filter(result=>result.ok).length,1,'Only one competing pending transition succeeds');
  assert.equal(await db.countCanonicalPairs(sender.id,recipient.id),1);
  const list=await sender.rpc('list_my_friends');
  if(list.body.friends.length){
    const removed=await Promise.all([
      sender.rpc('respond_friend',{relationship_id:id,action:'remove'}),
      recipient.rpc('respond_friend',{relationship_id:id,action:'remove'})
    ]);
    assert.equal(removed.filter(result=>result.ok).length,1);
  }
});

test('social calls hide room codes, require admitted membership and bind one-use tickets to actual peer',async()=>{
  const host=await db.user('socialhost'),member=await db.user('socialmember'),friend=await db.user('socialfriend'),outsider=await db.user('socialother');
  async function befriend(a,b){const result=await a.rpc('request_friend',{target_username:b.username});assert.equal(result.ok,true);assert.equal((await b.rpc('respond_friend',{relationship_id:result.body.relationship_id,action:'accept'})).ok,true);}
  await befriend(member,friend);
  const code='social'+crypto.randomUUID().replaceAll('-','').slice(0,12);
  const hostIdentity=(await host.rpc('register_call_identity',{peer_id:'conecta-room-'+code})).body.reference;
  const memberPeer='member-'+crypto.randomUUID(),friendPeer='friend-'+crypto.randomUUID();
  const memberIdentity=(await member.rpc('register_call_identity',{peer_id:memberPeer})).body.reference;
  const friendIdentity=(await friend.rpc('register_call_identity',{peer_id:friendPeer})).body.reference;
  assert.equal((await host.rpc('social_heartbeat',{reference:hostIdentity,room_code:code,hosting:true})).ok,true);
  assert.equal((await member.rpc('social_heartbeat',{reference:memberIdentity,room_code:code,hosting:false})).ok,false,'Nonmember cannot claim call status');
  assert.equal((await friend.rpc('social_send',{target_username:member.username,kind:'invite'})).ok,false,'Nonmember cannot invite');
  assert.equal((await host.rpc('social_admit_member',{room_code:code,reference:memberIdentity})).ok,true);
  assert.equal((await member.rpc('social_heartbeat',{reference:memberIdentity,room_code:code,hosting:false})).ok,true);
  const list=await friend.rpc('list_social_calls');
  assert.equal(list.ok,true);assert.equal(list.body.friends[0].in_call,true);
  assert.equal(JSON.stringify(list.body).includes(code),false,'Friend sees status, not the room code');
  assert.equal((await outsider.rpc('list_social_calls')).body.friends.length,0);
  assert.equal((await db.anonymous.rpc('list_social_calls')).ok,false);
  const request=await friend.rpc('social_send',{target_username:member.username,kind:'request'});
  assert.equal(request.ok,true);
  assert.equal((await friend.rpc('social_join',{action_id:request.body})).ok,false,'Request needs explicit approval');
  assert.equal((await outsider.rpc('social_respond',{action_id:request.body,approve:true})).ok,false);
  assert.equal((await member.rpc('social_respond',{action_id:request.body,approve:true})).ok,true,'Admitted nonhost can approve own friend');
  const join=await friend.rpc('social_join',{action_id:request.body});
  assert.equal(join.ok,true);assert.equal(join.body.room_code,code);
  const args={ticket:join.body.ticket,reference:friendIdentity,peer_id:friendPeer,room_code:code};
  assert.equal((await member.rpc('social_consume_ticket',args)).body,false,'Only actual host consumes tickets');
  assert.equal((await host.rpc('social_consume_ticket',{...args,peer_id:'forged-peer'})).body,false);
  assert.equal((await host.rpc('social_consume_ticket',{...args,room_code:'wrongroom'})).body,false);
  assert.equal((await host.rpc('social_consume_ticket',args)).body,true);
  assert.equal((await host.rpc('social_consume_ticket',args)).body,false,'Ticket cannot be replayed');
  const invitation=await member.rpc('social_send',{target_username:friend.username,kind:'invite'});
  assert.equal(invitation.ok,true);
  assert.equal((await friend.rpc('social_join',{action_id:invitation.body})).ok,true,'Direct invitation has an enter button without manual URL exchange');
  await host.rpc('social_remove_member',{room_code:code,reference:memberIdentity});
  assert.equal((await friend.rpc('list_social_calls')).body.friends[0].in_call,false);
  assert.equal((await member.rpc('social_heartbeat',{reference:memberIdentity,room_code:code,hosting:false})).ok,false);
  assert.equal((await friend.rpc('social_join',{action_id:invitation.body})).ok,false,'Departed sponsors invalidate invitations');
  await host.rpc('social_leave',{reference:hostIdentity});
});
test('background selection belongs to its account and accepts only built-in choices',async()=>{
  assert.equal((await db.A.rpc('save_my_background',{background:'stars'})).body,'stars');
  assert.equal((await db.A.rpc('get_my_background')).body,'stars');
  assert.equal((await db.B.rpc('get_my_background')).body,'gamer');
  assert.equal((await db.A.rpc('save_my_background',{background:'https://evil.example'})).ok,false);
  assert.equal((await db.anonymous.rpc('get_my_background')).ok,false);
});

test('signed-in participants can invite friends even when the room host is a guest',async()=>{
  const member=await db.user('guestmember'),friend=await db.user('guestfriend');
  const request=await member.rpc('request_friend',{target_username:friend.username});
  assert.equal((await friend.rpc('respond_friend',{relationship_id:request.body.relationship_id,action:'accept'})).ok,true);
  const code='guest'+crypto.randomUUID().replaceAll('-','').slice(0,12),secret=crypto.randomUUID();
  const control={room_code:code,host_secret:secret};
  const created=await db.anonymous.rpc('social_guest_control',control);
  assert.equal(created.ok,true,JSON.stringify(created.body));
  const reference=(await member.rpc('register_call_identity',{peer_id:'member-'+crypto.randomUUID()})).body.reference;
  assert.equal((await db.anonymous.rpc('social_guest_control',{...control,reference})).ok,true);
  assert.equal((await db.anonymous.rpc('social_guest_control',{...control,host_secret:crypto.randomUUID(),reference})).ok,false,'Room code alone is not host authority');
  assert.equal((await member.rpc('social_heartbeat',{reference,room_code:code,hosting:false})).ok,true);
  const invitation=await member.rpc('social_send',{target_username:friend.username,kind:'invite'});
  assert.equal(invitation.ok,true);
  const joined=await friend.rpc('social_join',{action_id:invitation.body});
  assert.equal(joined.ok,true);
  const actualPeer='guestfriend-'+crypto.randomUUID();
  const friendReference=(await friend.rpc('register_call_identity',{peer_id:actualPeer})).body.reference;
  const args={ticket:joined.body.ticket,reference:friendReference,peer_id:actualPeer,room_code:code};
  assert.equal((await db.anonymous.rpc('social_consume_ticket',args)).body,false,'Anonymous callers without host capability cannot admit');
  assert.equal((await db.anonymous.rpc('social_consume_ticket',{...args,host_secret:secret})).body,true);
  await db.anonymous.rpc('social_guest_control',{...control,closing:true});
  assert.equal((await friend.rpc('list_social_calls')).body.friends[0].in_call,false);
});
