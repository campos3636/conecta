(function(root,factory) {
  const api=factory(root);
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.CamposCallIdentity=api;
})(typeof globalThis==='object'?globalThis:this,function(root) {
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validPeer=value=>typeof value==='string' && value.length>0 && value.length<=200;
  function create({account,clock=()=>Date.now(),setInterval:schedule=root.setInterval,clearInterval:cancel=root.clearInterval,onReference=()=>{}}={}) {
    let generation=0,disposed=false,peerId=null,reference=null,owner=null,timer=null,expires=0,refreshing=null;
    const clearTimer=()=>{if(timer!==null)cancel(timer);timer=null;};
    function sameOwner(id) {
      const snapshot=account.getSnapshot();
      return snapshot.status==='authenticated' && snapshot.userId===id;
    }
    async function refresh(actualPeerId) {
      if(disposed || !validPeer(actualPeerId) || actualPeerId!==peerId || !sameOwner(owner)) return null;
      if(refreshing)return refreshing;
      const version=generation,id=owner;
      const previousReference=reference;
      if(reference && expires<=clock())reference=null;
      const pending=(async()=>{
        try {
          const result=await account.rpc('register_call_identity',{peer_id:actualPeerId,reference},{expectedUserId:id});
          if(disposed || version!==generation || !sameOwner(id))return null;
          const until=Date.parse(result?.expires_at);
          if(!UUID.test(result?.reference) || !Number.isFinite(until) || until<=clock() || (reference && result.reference!==reference))return null;
          reference=result.reference;expires=until;
          if(previousReference && previousReference!==reference)onReference(reference,actualPeerId);
          return reference;
        } catch { return null; }
      })();
      refreshing=pending;
      try {return await pending;} finally {if(refreshing===pending)refreshing=null;}
    }
    async function end() {
      const previous=reference,id=owner;
      generation++;clearTimer();peerId=null;reference=null;owner=null;expires=0;refreshing=null;
      if(previous && sameOwner(id)) {
        try {await account.rpc('revoke_my_call_identity',{reference:previous},{expectedUserId:id});}catch{/* TTL expires even if offline. */}
      }
    }
    async function begin(actualPeerId) {
      if(disposed || !validPeer(actualPeerId))return null;
      await end();
      if(disposed)return null;
      const snapshot=account.getSnapshot();
      if(snapshot.status!=='authenticated' || !snapshot.userId)return null;
      peerId=actualPeerId;owner=snapshot.userId;
      const version=generation;
      const result=await refresh(actualPeerId);
      if(result && !disposed && version===generation)timer=schedule(()=>refresh(actualPeerId),300000);
      return result;
    }
    async function resolve(value,actualPeerId) {
      if(disposed || typeof value!=='string' || !UUID.test(value) || !validPeer(actualPeerId))return null;
      const version=generation;
      try {
        const result=await account.rpc('resolve_call_identity',{reference:value,peer_id:actualPeerId});
        if(disposed || version!==generation || !result)return null;
        const profile={id:result.id,username:result.username,displayName:result.displayName,avatar:result.avatar,avatarPath:result.avatarPath??null};
        if(!UUID.test(profile.id) || !/^[a-z0-9_]{3,24}$/.test(profile.username) || typeof profile.displayName!=='string' || !profile.displayName.length || [...profile.displayName].length>30 || !['gamepad','headset','fox','cat','robot','rocket','ghost','panda'].includes(profile.avatar))return null;
        return profile;
      }catch{return null;}
    }
    function dispose() {if(disposed)return;void end();disposed=true;}
    return {begin,resolve,refresh,end,dispose};
  }
  return {create};
});
