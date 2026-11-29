(function(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CamposProfileImage = api;
})(typeof globalThis === 'object' ? globalThis : this, function(root) {
  const BUCKET = 'calls-avatars';
  const MAX_INPUT = 5 * 1024 * 1024;
  const MAX_OUTPUT = 256 * 1024;
  const MAX_SIDE = 256;
  const MAX_PIXELS = 40_000_000;
  const MIME_BY_TYPE = {png:'image/png',jpeg:'image/jpeg',webp:'image/webp'};
  const EXTENSIONS = {png:['png'],jpeg:['jpg','jpeg'],webp:['webp']};
  const EXTENSION_BY_MIME = {'image/webp':'webp','image/jpeg':'jpg','image/png':'png'};
  const ALLOWED = Object.values(MIME_BY_TYPE);
  const OBJECT_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$/;
  const LOOPBACK = ['127.0.0.1','localhost','[::1]'];

  function failure(code) { const error = new Error(code); error.code = code; return error; }
  function u16(bytes,at) { return (bytes[at] << 8) | bytes[at + 1]; }
  function u32(bytes,at) { return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3]; }
  function u24le(bytes,at) { return bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16); }
  function fourcc(bytes,at) { return String.fromCharCode(bytes[at],bytes[at + 1],bytes[at + 2],bytes[at + 3]); }

  async function readHeader(file) {
    const size = Math.min(Number(file.size) || 0, 256 * 1024);
    return new Uint8Array(await file.slice(0,size).arrayBuffer());
  }

  function pngInfo(bytes) {
    const signature = [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
    if (!signature.every((value,index) => bytes[index] === value)) return null;
    if (bytes.length < 33) return {type:'png',width:0,height:0,animated:false};
    const width = u32(bytes,16), height = u32(bytes,20);
    let animated = false, at = 8;
    while (at + 8 <= bytes.length) {
      const length = u32(bytes,at);
      if (length > bytes.length || at + 12 + length > bytes.length) break;
      const type = fourcc(bytes,at + 4);
      if (type === 'acTL') { animated = true; break; }
      if (type === 'IDAT') break;
      at += 12 + length;
    }
    return {type:'png',width,height,animated};
  }

  function jpegInfo(bytes) {
    if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    if (bytes.length < 4) return {type:'jpeg',width:0,height:0,animated:false};
    let at = 2, width = 0, height = 0;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) { at++; continue; }
      const marker = bytes[at + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const length = u16(bytes,at + 2);
      if (length < 2) break;
      const startOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker);
      if (startOfFrame) {
        if (at + 9 > bytes.length) return null;
        height = u16(bytes,at + 5); width = u16(bytes,at + 7);
        break;
      }
      at += 2 + length;
    }
    return width && height ? {type:'jpeg',width,height,animated:false} : {type:'jpeg',width:0,height:0,animated:false};
  }

  function webpInfo(bytes) {
    if (bytes.length < 30 || fourcc(bytes,0) !== 'RIFF' || fourcc(bytes,8) !== 'WEBP') return null;
    let width = 0, height = 0, animated = false, at = 12;
    while (at + 8 <= bytes.length) {
      const type = fourcc(bytes,at), length = bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24);
      if (length < 0 || at + 8 + length > bytes.length) break;
      if (type === 'VP8X' && length >= 10) {
        animated = animated || Boolean(bytes[at + 8] & 0x02);
        width = u24le(bytes,at + 12) + 1; height = u24le(bytes,at + 15) + 1;
      } else if (type === 'ANIM') {
        animated = true;
      } else if (type === 'VP8 ' && length >= 10 && !width) {
        width = (bytes[at + 14] | (bytes[at + 15] << 8)) & 0x3fff;
        height = (bytes[at + 16] | (bytes[at + 17] << 8)) & 0x3fff;
      } else if (type === 'VP8L' && length >= 5 && !width) {
        const bits = bytes[at + 9] | (bytes[at + 10] << 8) | (bytes[at + 11] << 16) | (bytes[at + 12] << 24);
        width = (bits & 0x3fff) + 1; height = ((bits >> 14) & 0x3fff) + 1;
      }
      at += 8 + length + (length & 1);
    }
    return width && height ? {type:'webp',width,height,animated} : null;
  }

  function inspectImage(bytes) {
    if (!bytes?.length) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return pngInfo(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegInfo(bytes);
    if (fourcc(bytes,0) === 'RIFF' && fourcc(bytes,8) === 'WEBP') return webpInfo(bytes);
    if (fourcc(bytes,0) === 'GIF8') return {type:'gif',width:0,height:0,animated:true};
    const text = new TextDecoder('latin1').decode(bytes.subarray(0,1024)).replace(/^\uFEFF/,'').trimStart();
    if (text.startsWith('<') && /<svg[\s>]/i.test(text)) return {type:'svg',width:0,height:0,animated:false};
    return null;
  }

  async function defaultDecode(file) {
    if (typeof root.createImageBitmap !== 'function') throw failure('INVALID_IMAGE');
    return root.createImageBitmap(file,{imageOrientation:'from-image'});
  }

  function canvasBlob(canvas,type,quality) {
    if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({type,quality});
    return new Promise(resolve => canvas.toBlob(resolve,type,quality));
  }

  async function defaultEncode(bitmap,{width,height}) {
    const canvas = typeof root.OffscreenCanvas === 'function'
      ? new root.OffscreenCanvas(width,height)
      : Object.assign(root.document.createElement('canvas'),{width,height});
    const context = canvas.getContext('2d');
    if (!context) throw failure('INVALID_IMAGE');
    context.drawImage(bitmap,0,0,width,height);
    let smallest = null;
    for (const type of ['image/webp','image/jpeg','image/png']) {
      for (const quality of type === 'image/png' ? [undefined] : [0.9,0.75,0.6]) {
        const blob = await canvasBlob(canvas,type,quality);
        if (!blob) continue;
        if (!smallest || blob.size < smallest.size) smallest = blob;
        if (blob.size <= MAX_OUTPUT) return blob;
      }
    }
    return smallest;
  }

  async function prepareAvatar(file,{decode,encode}={}) {
    if (!file || typeof file.size !== 'number' || typeof file.slice !== 'function') throw failure('UNSUPPORTED_IMAGE');
    if (file.size > MAX_INPUT) throw failure('IMAGE_TOO_LARGE');
    if (!file.size) throw failure('UNSUPPORTED_IMAGE');
    const info = inspectImage(await readHeader(file));
    if (!info || !MIME_BY_TYPE[info.type]) throw failure('UNSUPPORTED_IMAGE');
    if (info.animated) throw failure('ANIMATED_IMAGE');
    const declared = String(file.type || '').toLowerCase().replace('image/jpg','image/jpeg');
    if (declared !== MIME_BY_TYPE[info.type]) throw failure('MISLEADING_TYPE');
    const name = String(file.name || '').toLowerCase();
    const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    if (!EXTENSIONS[info.type].includes(extension)) throw failure('MISLEADING_TYPE');
    if (!(info.width > 0) || !(info.height > 0)) throw failure('INVALID_IMAGE');
    if (info.width * info.height > MAX_PIXELS) throw failure('IMAGE_TOO_MANY_PIXELS');

    let bitmap;
    try { bitmap = await (decode || defaultDecode)(file); }
    catch { throw failure('INVALID_IMAGE'); }
    if (!bitmap || !(bitmap.width > 0) || !(bitmap.height > 0)) {
      try { bitmap?.close?.(); } catch { /* nothing to release */ }
      throw failure('INVALID_IMAGE');
    }
    try {
      if (bitmap.width * bitmap.height > MAX_PIXELS) throw failure('IMAGE_TOO_MANY_PIXELS');
      const scale = Math.min(1,MAX_SIDE / Math.max(bitmap.width,bitmap.height));
      const width = Math.max(1,Math.round(bitmap.width * scale));
      const height = Math.max(1,Math.round(bitmap.height * scale));
      const blob = await (encode || defaultEncode)(bitmap,{width,height});
      if (!blob || typeof blob.size !== 'number' || !blob.size || !ALLOWED.includes(blob.type)) throw failure('INVALID_IMAGE');
      if (blob.size > MAX_OUTPUT) throw failure('OUTPUT_TOO_LARGE');
      return blob;
    } finally {
      try { bitmap.close?.(); } catch { /* already released */ }
    }
  }

  function avatarURL(config,path) {
    if (typeof path !== 'string' || !OBJECT_PATH.test(path)) return null;
    let base;
    try {
      if (typeof config?.url !== 'string') return null;
      base = new URL(config.url);
    } catch { return null; }
    const local = LOOPBACK.includes(base.hostname);
    if (!local && (base.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/i.test(base.hostname))) return null;
    if (local && !['http:','https:'].includes(base.protocol)) return null;
    if (base.username || base.password || base.search || base.hash || base.pathname !== '/') return null;
    return base.origin + '/storage/v1/object/public/' + BUCKET + '/' + path;
  }

  function extensionFor(type) {
    const extension = EXTENSION_BY_MIME[type];
    if (!extension) throw failure('INVALID_IMAGE');
    return extension;
  }

  function sameOwner(account,userId) {
    try {
      const snapshot = account?.getSnapshot?.();
      return snapshot?.status === 'authenticated' && snapshot.userId === userId;
    } catch { return false; }
  }

  async function safeDelete(account,path,expectedUserId) {
    try { await account.deleteAvatar(path,{expectedUserId}); } catch { /* best-effort cleanup */ }
  }

  async function replaceAvatar({account,file,expectedUserId,prepare=prepareAvatar}={}) {
    if (!account || typeof expectedUserId !== 'string' || typeof account.getSnapshot !== 'function') throw failure('ACCOUNT_CHANGED');
    const start = account.getSnapshot();
    if (!start || start.status !== 'authenticated' || start.userId !== expectedUserId) throw failure('ACCOUNT_CHANGED');
    const previous = start.profile?.avatarPath || null;
    const blob = await prepare(file);
    if (!sameOwner(account,expectedUserId)) throw failure('ACCOUNT_CHANGED');
    const path = expectedUserId + '/' + root.crypto.randomUUID() + '.' + extensionFor(blob.type);
    await account.uploadAvatar(path,blob,{expectedUserId});
    if (!sameOwner(account,expectedUserId)) { await safeDelete(account,path,expectedUserId); throw failure('ACCOUNT_CHANGED'); }
    let saved;
    try { saved = await account.saveProfile({avatarPath:path},{expectedUserId}); }
    catch (error) { await safeDelete(account,path,expectedUserId); throw error; }
    if (previous && previous !== path && sameOwner(account,expectedUserId)) await safeDelete(account,previous,expectedUserId);
    return saved;
  }

  async function removeAvatar({account,expectedUserId}={}) {
    if (!account || typeof expectedUserId !== 'string' || typeof account.getSnapshot !== 'function') throw failure('ACCOUNT_CHANGED');
    const start = account.getSnapshot();
    if (!start || start.status !== 'authenticated' || start.userId !== expectedUserId) throw failure('ACCOUNT_CHANGED');
    const previous = start.profile?.avatarPath || null;
    if (!previous) return start.profile;
    const saved = await account.saveProfile({avatarPath:null},{expectedUserId});
    if (sameOwner(account,expectedUserId)) await safeDelete(account,previous,expectedUserId);
    return saved;
  }

  return {
    BUCKET,MAX_INPUT,MAX_OUTPUT,MAX_SIDE,MAX_PIXELS,ALLOWED,
    inspectImage,prepareAvatar,avatarURL,extensionFor,replaceAvatar,removeAvatar
  };
});
