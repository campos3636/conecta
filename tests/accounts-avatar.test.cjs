const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createCallHarness } = require('./helpers/calls.cjs');
const { createAccountHarness, IDS } = require('./helpers/accounts.cjs');
const { createService } = require('../account-client.js');

let image = {};
try { image = require('../profile-image.js'); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }

const harness = createCallHarness();
const { client } = harness;
before(async () => { await harness.start(); });
after(async () => { await harness.stop(); });

const UID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const ALLOWED = ['image/jpeg','image/png','image/webp'];

const CRC_TABLE = Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type,data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length,0); head.write(type,4,'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),data])),0);
  return Buffer.concat([head,data,crc]);
}
function pngBytes(width,height,{animated=false,exif=false,headerOnly=false}={}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width,0); ihdr.writeUInt32BE(height,4);
  ihdr[8]=8; ihdr[9]=6; ihdr[10]=0; ihdr[11]=0; ihdr[12]=0;
  const parts = [Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr)];
  if (exif) parts.push(chunk('eXIf',Buffer.from('Exif\u0000\u0000SECRET-CAMERA-MODEL','latin1')));
  if (animated) { const actl = Buffer.alloc(8); actl.writeUInt32BE(2,0); actl.writeUInt32BE(0,4); parts.push(chunk('acTL',actl)); }
  if (!headerOnly) {
    const raw = Buffer.alloc(height*(width*4+1));
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const at = y*(width*4+1)+1+x*4;
      raw[at]=x*7%256; raw[at+1]=y*11%256; raw[at+2]=(x+y)%256; raw[at+3]=255;
    }
    parts.push(chunk('IDAT',zlib.deflateSync(raw)));
  }
  parts.push(chunk('IEND',Buffer.alloc(0)));
  return Buffer.concat(parts);
}
function jpegBytes(width,height,{exif=false}={}) {
  const app0 = Buffer.concat([Buffer.from([0xff,0xe0,0x00,0x10]),Buffer.from('JFIF\u0000','latin1'),Buffer.from([1,1,0,0,1,0,1,0,0])]);
  const exifData = Buffer.from('Exif\u0000\u0000SECRET','latin1');
  const app1 = exif ? Buffer.concat([Buffer.from([0xff,0xe1,0x00,exifData.length+2]),exifData]) : Buffer.alloc(0);
  const sof = Buffer.from([0xff,0xc0,0x00,0x11,0x08,height>>8,height&0xff,width>>8,width&0xff,0x03,0x01,0x22,0x00,0x02,0x11,0x01,0x03,0x11,0x01]);
  return Buffer.concat([Buffer.from([0xff,0xd8]),app0,app1,sof,Buffer.from([0xff,0xd9])]);
}
function webpChunk(type,data) {
  const head = Buffer.alloc(8);
  head.write(type,0,'ascii'); head.writeUInt32LE(data.length,4);
  return Buffer.concat([head,data]);
}
function webpBytes(width,height,{animated=false}={}) {
  const vp8x = Buffer.alloc(10);
  vp8x[0]=animated?0x02:0x00;
  const w=width-1,h=height-1;
  vp8x[4]=w>>16; vp8x[5]=w>>8; vp8x[6]=w;
  vp8x[7]=h>>16; vp8x[8]=h>>8; vp8x[9]=h;
  const parts = [webpChunk('VP8X',vp8x)];
  if (animated) parts.push(webpChunk('ANIM',Buffer.alloc(6)));
  const body = Buffer.concat([Buffer.from('WEBP','ascii'),...parts]);
  const riff = Buffer.alloc(8); riff.write('RIFF',0,'ascii'); riff.writeUInt32LE(body.length,4);
  return Buffer.concat([riff,body]);
}
const fileOf = (bytes,name,type) => new File([bytes],name,{type});

test('profile image: rejects SVG, GIF, APNG and animated WebP before decoding', async () => {
  assert.equal(typeof image.prepareAvatar,'function','CamposProfileImage.prepareAvatar must exist');
  let decoded = 0;
  const decode = async () => { decoded++; return {width:10,height:10,close(){}}; };
  const cases = [
    [fileOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>'),'photo.svg','image/svg+xml'),'UNSUPPORTED_IMAGE'],
    [fileOf(Buffer.concat([Buffer.from('GIF89a','ascii'),Buffer.from([10,0,10,0])]),'photo.gif','image/gif'),'UNSUPPORTED_IMAGE'],
    [fileOf(pngBytes(10,10,{animated:true}),'photo.png','image/png'),'ANIMATED_IMAGE'],
    [fileOf(webpBytes(10,10,{animated:true}),'photo.webp','image/webp'),'ANIMATED_IMAGE']
  ];
  for (const [file,code] of cases) await assert.rejects(image.prepareAvatar(file,{decode}),error=>error.code===code,code);
  assert.equal(decoded,0,'Unsupported or animated bytes are refused before any decode or canvas work');
});

test('profile image: misleading extension or MIME is refused instead of guessed', async () => {
  const cases = [
    fileOf(pngBytes(8,8),'photo.jpg','image/jpeg'),
    fileOf(pngBytes(8,8),'photo.png','image/jpeg'),
    fileOf(jpegBytes(8,8),'photo.png','image/png'),
    fileOf(pngBytes(8,8),'photo.exe','image/png'),
    fileOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),'photo.png','image/png')
  ];
  for (const file of cases) {
    await assert.rejects(image.prepareAvatar(file),error=>['MISLEADING_TYPE','UNSUPPORTED_IMAGE'].includes(error.code),file.name);
  }
});

test('profile image: unreadable, oversized and huge-pixel files fail honestly before canvas', async () => {
  await assert.rejects(image.prepareAvatar(fileOf(Buffer.alloc(5*1024*1024+1),'big.png','image/png')),error=>error.code==='IMAGE_TOO_LARGE');
  let decoded = 0;
  await assert.rejects(image.prepareAvatar(fileOf(pngBytes(8000,6000,{headerOnly:true}),'huge.png','image/png'),{decode:async()=>{decoded++;return {width:8000,height:6000,close(){}};}}),error=>error.code==='IMAGE_TOO_MANY_PIXELS');
  assert.equal(decoded,0,'More than 40 megapixels is refused from the header before decoding');
  let encoded = 0;
  await assert.rejects(image.prepareAvatar(fileOf(pngBytes(10,10),'small.png','image/png'),{
    decode:async()=>({width:8000,height:6000,close(){}}),
    encode:async()=>{encoded++;return new Blob(['x'],{type:'image/webp'});}
  }),error=>error.code==='IMAGE_TOO_MANY_PIXELS');
  assert.equal(encoded,0,'A decode that reports too many pixels never reaches the encoder');
  await assert.rejects(image.prepareAvatar(fileOf(Buffer.from([0xff,0xd8,0xff]),'broken.jpg','image/jpeg')),error=>error.code==='INVALID_IMAGE');
  await assert.rejects(image.prepareAvatar(fileOf(Buffer.alloc(0),'empty.png','image/png')),error=>error.code==='UNSUPPORTED_IMAGE');
  await assert.rejects(image.prepareAvatar(fileOf(pngBytes(10,10),'photo.png','image/png'),{decode:async()=>{throw new Error('decoder exploded');}}),error=>error.code==='INVALID_IMAGE');
});

test('profile image: output is bounded to 256x256, 256 KiB and re-encoded bytes', async () => {
  let closed = false, encoded = null;
  const decode = async () => ({width:1024,height:512,close(){closed=true;}});
  const encode = async (bitmap,size) => { encoded=size; return new Blob([Buffer.alloc(2048)],{type:'image/webp'}); };
  const blob = await image.prepareAvatar(fileOf(pngBytes(1024,512,{headerOnly:true}),'wide.png','image/png'),{decode,encode});
  assert.deepEqual(encoded,{width:256,height:128},'The longest side is scaled to 256 without distortion');
  assert.ok(blob.size<=256*1024);
  assert.ok(ALLOWED.includes(blob.type),'Output is JPEG, PNG or WebP');
  assert.equal(closed,true,'The decoded bitmap is always released');
  let small = null;
  await image.prepareAvatar(fileOf(pngBytes(100,50,{headerOnly:true}),'small.png','image/png'),{decode:async()=>({width:100,height:50,close(){}}),encode:async(bitmap,size)=>{small=size;return new Blob(['ok'],{type:'image/webp'});}});
  assert.deepEqual(small,{width:100,height:50},'Small images are never upscaled');
  await assert.rejects(image.prepareAvatar(fileOf(pngBytes(600,400,{headerOnly:true}),'big.png','image/png'),{decode:async()=>({width:600,height:400,close(){}}),encode:async()=>new Blob([Buffer.alloc(256*1024+1)],{type:'image/webp'})}),error=>error.code==='OUTPUT_TOO_LARGE');
  const withExif = fileOf(jpegBytes(20,20,{exif:true}),'camera.jpg','image/jpeg');
  const clean = await image.prepareAvatar(withExif,{decode:async()=>({width:20,height:20,close(){}}),encode:async()=>new Blob([Buffer.from('clean-webp-bytes')],{type:'image/webp'})});
  assert.equal(Buffer.from(await clean.arrayBuffer()).includes('SECRET'),false,'Original metadata never reaches the output blob');
});

test('profile image: avatarURL only builds public URLs for own-object paths', () => {
  assert.equal(typeof image.avatarURL,'function');
  const config = {url:'https://calls-tests.supabase.co',publishableKey:'sb_publishable_calls_test_only'};
  const path = UID + '/' + UUID + '.webp';
  assert.equal(image.avatarURL(config,path),'https://calls-tests.supabase.co/storage/v1/object/public/calls-avatars/' + path);
  assert.equal(image.avatarURL(config,UID + '/' + UUID + '.jpg'),'https://calls-tests.supabase.co/storage/v1/object/public/calls-avatars/' + UID + '/' + UUID + '.jpg');
  for (const bad of [null,'','https://evil.example/photo.webp','../' + path,UID + '/../' + UUID + '.webp',UID + '/' + UUID + '.svg',UID + '/' + UUID + '.webp?x=1',UID + '\\' + UUID + '.webp','/storage/v1/object/public/calls-avatars/' + path,UID + '/' + UUID + '.webp#x']) {
    assert.equal(image.avatarURL(config,bad),null,String(bad));
  }
  assert.equal(image.avatarURL({url:'https://evil.example'},path),null);
  assert.equal(image.avatarURL(null,path),null);
});

function fakeAccount({userId=UID,avatarPath=null,uploadAvatar,saveProfile,deleteAvatar}={}) {
  const calls = [];
  let snapshot = {status:'authenticated',userId,profile:{id:userId,username:'ana',displayName:'Ana',avatar:'fox',avatarPath},preferences:null};
  const copy = value => JSON.parse(JSON.stringify(value));
  return {
    calls,
    getSnapshot:()=>copy(snapshot),
    setSnapshot:next=>{snapshot=next;},
    async uploadAvatar(path,blob,options) { calls.push({type:'upload',path,blob,options}); if (uploadAvatar) return uploadAvatar(path,blob,options); return path; },
    async saveProfile(patch,options) { calls.push({type:'save',patch,options}); if (saveProfile) return saveProfile(patch,options); snapshot={...snapshot,profile:{...snapshot.profile,...patch}}; return copy(snapshot.profile); },
    async deleteAvatar(path,options) { calls.push({type:'delete',path,options}); if (deleteAvatar) return deleteAvatar(path,options); return true; }
  };
}
const prepared = async () => new Blob([Buffer.alloc(128)],{type:'image/webp'});

test('avatar transport: binds upload and deletion to the validated owner token', async t => {
  const h = createAccountHarness();
  t.after(() => h.close());
  await h.seed('A');
  const requests = [];
  const account = createService({...h,fetcher:async(url,options) => {
    requests.push({url,options});
    return new Response(JSON.stringify({Key:'calls-avatars/test'}),{status:200});
  }});
  await account.start(); t.after(() => account.dispose());
  const path = IDS.A + '/' + UUID + '.webp';
  assert.equal(typeof account.uploadAvatar,'function');
  await account.uploadAvatar(path,await prepared(),{expectedUserId:IDS.A});
  await account.deleteAvatar(path,{expectedUserId:IDS.A});
  assert.equal(requests.length,2);
  assert.equal(requests[0].options.method,'POST');
  assert.equal(requests[0].options.headers['x-upsert'],'false');
  assert.equal(requests[0].options.headers['Content-Type'],'image/webp');
  assert.ok(requests[0].url.endsWith('/storage/v1/object/calls-avatars/' + path));
  assert.equal(requests[1].options.method,'DELETE');
  assert.deepEqual(JSON.parse(requests[1].options.body),{prefixes:[path]});
  for (const {options} of requests) {
    const token = options.headers.Authorization.slice(7);
    assert.equal(JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub,IDS.A);
  }
  await assert.rejects(account.uploadAvatar(IDS.B + '/' + UUID + '.webp',await prepared(),{expectedUserId:IDS.A}),error=>error.code==='INVALID_AVATAR');
  await assert.rejects(account.uploadAvatar(path,new Blob(['svg'],{type:'image/svg+xml'}),{expectedUserId:IDS.A}),error=>error.code==='INVALID_AVATAR');
  await assert.rejects(account.uploadAvatar(path,new Blob([Buffer.alloc(262145)],{type:'image/webp'}),{expectedUserId:IDS.A}),error=>error.code==='INVALID_AVATAR');
  await assert.rejects(account.deleteAvatar(path,{expectedUserId:IDS.B}),error=>error.code==='ACCOUNT_CHANGED');
  assert.equal(requests.length,2,'Invalid operations never reach Storage');
});

test('profile image: upload then save, and the replaced blob is removed only afterwards', async () => {
  assert.equal(typeof image.replaceAvatar,'function');
  const previous = UID + '/' + UUID + '.webp';
  const account = fakeAccount({avatarPath:previous});
  const profile = await image.replaceAvatar({account,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:UID,prepare:prepared});
  assert.deepEqual(account.calls.map(call=>call.type),['upload','save','delete']);
  const uploaded = account.calls[0];
  assert.match(uploaded.path,new RegExp('^' + UID + '/[0-9a-f-]{36}\\.webp$'));
  assert.equal(uploaded.options.expectedUserId,UID);
  assert.equal(account.calls[1].patch.avatarPath,uploaded.path);
  assert.equal(account.calls[2].path,previous,'The old valid photo is removed after the new reference is confirmed');
  assert.equal(profile.avatarPath,uploaded.path);
});

test('profile image: failed upload or save keeps the previous avatar and cleans the new blob', async () => {
  const previous = UID + '/' + UUID + '.webp';
  const uploadFails = fakeAccount({avatarPath:previous,uploadAvatar:async()=>{throw Object.assign(new Error('offline'),{code:'REQUEST_FAILED'});}});
  await assert.rejects(image.replaceAvatar({account:uploadFails,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:UID,prepare:prepared}),error=>error.code==='REQUEST_FAILED');
  assert.deepEqual(uploadFails.calls.map(call=>call.type),['upload']);
  assert.equal(uploadFails.getSnapshot().profile.avatarPath,previous);

  let uploadedPath = null;
  const saveFails = fakeAccount({avatarPath:previous,uploadAvatar:async path=>{uploadedPath=path;return path;},saveProfile:async()=>{throw Object.assign(new Error('write failed'),{code:'REQUEST_FAILED'});}});
  await assert.rejects(image.replaceAvatar({account:saveFails,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:UID,prepare:prepared}),error=>error.code==='REQUEST_FAILED');
  assert.deepEqual(saveFails.calls.map(call=>call.type),['upload','save','delete']);
  assert.equal(saveFails.calls[2].path,uploadedPath,'The failed new blob is cleaned up');
  assert.notEqual(saveFails.calls[2].path,previous,'The previous valid blob is never deleted on failure');
});

test('profile image: logout or an account switch during processing cancels publication', async () => {
  const account = fakeAccount();
  let release;
  const pending = image.replaceAvatar({account,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:UID,prepare:()=>new Promise(resolve=>{release=resolve;})});
  await new Promise(setImmediate);
  account.setSnapshot({status:'authenticated',userId:OTHER,profile:{id:OTHER,username:'bia',displayName:'Bia',avatar:'cat',avatarPath:null},preferences:null});
  release(await prepared());
  await assert.rejects(pending,error=>error.code==='ACCOUNT_CHANGED');
  assert.equal(account.calls.length,0,'Nothing is uploaded or saved for the new owner');

  const second = fakeAccount();
  let releaseSecond;
  const pendingSecond = image.replaceAvatar({account:second,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:UID,prepare:()=>new Promise(resolve=>{releaseSecond=resolve;})});
  await new Promise(setImmediate);
  second.setSnapshot({status:'guest',userId:null,profile:null,preferences:null});
  releaseSecond(await prepared());
  await assert.rejects(pendingSecond,error=>error.code==='ACCOUNT_CHANGED');
  assert.equal(second.calls.length,0);

  const wrong = fakeAccount();
  await assert.rejects(image.replaceAvatar({account:wrong,file:fileOf(pngBytes(20,20),'photo.png','image/png'),expectedUserId:OTHER,prepare:prepared}),error=>error.code==='ACCOUNT_CHANGED');
  assert.equal(wrong.calls.length,0);
});

test('profile image: removing clears the reference first and then deletes the blob', async () => {
  assert.equal(typeof image.removeAvatar,'function');
  const previous = UID + '/' + UUID + '.webp';
  const account = fakeAccount({avatarPath:previous});
  const profile = await image.removeAvatar({account,expectedUserId:UID});
  assert.deepEqual(account.calls.map(call=>call.type),['save','delete']);
  assert.equal(account.calls[0].patch.avatarPath,null);
  assert.equal(account.calls[1].path,previous);
  assert.equal(profile.avatarPath,null);

  const deleteFails = fakeAccount({avatarPath:previous,deleteAvatar:async()=>{throw new Error('storage offline');}});
  assert.equal((await image.removeAvatar({account:deleteFails,expectedUserId:UID})).avatarPath,null,'The reference is cleared even if the blob cleanup fails');

  const noPhoto = fakeAccount();
  assert.equal((await image.removeAvatar({account:noPhoto,expectedUserId:UID})).avatarPath,null);
  assert.equal(noPhoto.calls.length,0,'Removing when there is no photo makes no request');
});

test('account ui: public photo picker previews, warns and falls back to the icon on image error', {timeout:90000}, async t => {
  const page = await client(t);
  const png = pngBytes(32,32);
  await page.route('https://calls-tests.supabase.co/**',route=>route.fulfill({status:200,contentType:'image/png',body:png}));
  await page.goto(harness.baseURL + '/sala.html?sala=teste');
  await page.locator('#account-open').waitFor();
  await page.evaluate(async uid => {
    document.getElementById('account-open')?.remove();
    document.getElementById('account-panel')?.remove();
    window.CAMPOS_ACCOUNTS_CONFIG = {url:'https://calls-tests.supabase.co',publishableKey:'sb_publishable_calls_test_only'};
    const listeners = [], calls = [];
    let snapshot = {status:'authenticated',userId:uid,profile:{id:uid,username:'ana',displayName:'Ana',avatar:'fox',avatarPath:null},preferences:{theme:'green',soundsEnabled:true,soundVolume:50}};
    const copy = value => JSON.parse(JSON.stringify(value));
    window.__photoCalls = calls;
    window.__fakeAccount = {
      getSnapshot:()=>copy(snapshot),
      subscribe:listener=>{listeners.push(listener);listener(copy(snapshot));return()=>{};},
      signIn:async()=>{},signUp:async()=>({}),requestPasswordReset:async()=>{},finishPasswordReset:async()=>{},signOut:async()=>{},
      async uploadAvatar(path,blob,options){calls.push(['upload',path,blob.type,options]);return path;},
      async saveProfile(patch,options){calls.push(['save',patch,options]);snapshot={...snapshot,profile:{...snapshot.profile,...patch}};return copy(snapshot.profile);},
      async deleteAvatar(path,options){calls.push(['delete',path,options]);return true;}
    };
    const preferences = window.CamposPreferences.createStore({storage:localStorage,writeRemote:async(owner,patch)=>patch});
    preferences.activateGuest();
    window.CamposAccountUI.mount({account:window.__fakeAccount,preferences});
  },UID);
  await page.locator('#account-open').click();
  await page.locator('#account-profile').waitFor({state:'visible'});
  assert.match(await page.locator('#account-profile').textContent(),/pública/i,'The editor warns that the photo is public');
  const input = page.locator('#profile-photo-input');
  assert.equal(await input.count(),1);
  assert.equal(await input.getAttribute('accept'),'image/jpeg,image/png,image/webp');
  const tilesBefore = await page.locator('.videos .tile').count();
  const mediaBefore = await page.evaluate(() => window.__mediaCalls || 0);
  await input.setInputFiles({name:'photo.png',mimeType:'image/png',buffer:png});
  const photo = page.locator('#profile-photo');
  await photo.waitFor({state:'visible'});
  assert.match(await photo.getAttribute('src'),new RegExp('/storage/v1/object/public/calls-avatars/' + UID + '/[0-9a-f-]{36}\\.(webp|jpg|png)$'));
  assert.equal(await page.locator('#profile-photo-fallback').isVisible(),false);
  const calls = await page.evaluate(() => window.__photoCalls.map(call=>call[0]));
  assert.deepEqual(calls,['upload','save'],'The reference is saved only after a confirmed upload');
  assert.equal(await page.locator('.videos .tile').count(),tilesBefore,'A profile photo never creates or replaces a camera tile');
  assert.equal(await page.evaluate(() => window.__mediaCalls || 0),mediaBefore,'No new media connection is created for a photo');
  await page.evaluate(() => document.getElementById('profile-photo').dispatchEvent(new Event('error')));
  await page.locator('#profile-photo-fallback').waitFor({state:'visible'});
  assert.equal(await photo.isVisible(),false,'A broken photo falls back to the icon');
  await page.locator('#profile-photo-remove').click();
  await page.locator('#profile-photo-fallback').waitFor({state:'visible'});
  const after = await page.evaluate(() => window.__photoCalls.map(call=>call[0]));
  assert.deepEqual(after.slice(-2),['save','delete'],'Removal clears the reference before deleting the blob');
});

test('profile image: the browser re-encodes a real photo within limits and strips metadata', {timeout:90000}, async t => {
  const page = await client(t);
  const source = pngBytes(600,400,{exif:true});
  const result = await page.evaluate(async bytes => {
    const file = new File([new Uint8Array(bytes)],'camera.png',{type:'image/png'});
    const blob = await window.CamposProfileImage.prepareAvatar(file);
    const bitmap = await createImageBitmap(blob);
    const raw = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder('latin1').decode(raw);
    return {size:blob.size,type:blob.type,width:bitmap.width,height:bitmap.height,secret:text.includes('SECRET-CAMERA-MODEL')};
  },Array.from(source));
  assert.ok(result.size>0 && result.size<=256*1024,'Output stays under 256 KiB: ' + result.size);
  assert.ok(result.width<=256 && result.height<=256,'Output stays within 256x256: ' + result.width + 'x' + result.height);
  assert.ok(ALLOWED.includes(result.type),'Output is JPEG, PNG or WebP: ' + result.type);
  assert.equal(result.secret,false,'Original EXIF metadata is discarded');
});
