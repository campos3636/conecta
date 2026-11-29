(function(root,factory){
  const api=factory(root);
  if(typeof module==='object' && module.exports)module.exports=api;
  else root.CamposNotifications=api;
})(typeof globalThis==='object'?globalThis:this,function(root){
  function createPlayer({getPreferences,createContext=()=>new (root.AudioContext || root.webkitAudioContext)(),onBlocked=()=>{}}={}){
    let context=null,disposed=false,blocked=false;
    const active=new Set();
    function notifyBlocked(){if(blocked)return;blocked=true;try{onBlocked();}catch{/* A view cannot break playback. */}}
    function ensureContext(){if(!context)context=createContext();return context;}
    async function unlock(){
      if(disposed)return false;
      try{
        const audio=ensureContext();
        if(audio.state!=='running')await audio.resume();
        if(disposed || audio.state!=='running'){notifyBlocked();return false;}
        blocked=false;return true;
      }catch{notifyBlocked();return false;}
    }
    function cleanup(note){
      active.delete(note);note.oscillator.onended=null;
      try{note.oscillator.disconnect();}catch{}
      try{note.gain.disconnect();}catch{}
    }
    function play(kind){
      if(disposed || !['enter','leave'].includes(kind))return false;
      let preferences;
      try{preferences=getPreferences();}catch{return false;}
      const volume=Math.max(0,Math.min(100,Number(preferences?.soundVolume)||0));
      if(preferences?.soundsEnabled!==true || !volume)return false;
      try{
        const audio=ensureContext();
        if(audio.state!=='running'){notifyBlocked();return false;}
        const frequencies=kind==='enter'?[660,880]:[660,440];
        const start=audio.currentTime;
        for(let i=0;i<frequencies.length;i++){
          const oscillator=audio.createOscillator(),gain=audio.createGain();
          const note={oscillator,gain};active.add(note);
          const at=start+i*0.16;
          oscillator.type='sine';oscillator.frequency.setValueAtTime(frequencies[i],at);
          gain.gain.setValueAtTime(0,at);
          gain.gain.linearRampToValueAtTime(0.12*volume/100,at+0.015);
          gain.gain.linearRampToValueAtTime(0,at+0.15);
          oscillator.connect(gain);gain.connect(audio.destination);
          oscillator.onended=()=>cleanup(note);
          oscillator.start(at);oscillator.stop(at+0.15);
        }
        return true;
      }catch{notifyBlocked();return false;}
    }
    function dispose(){
      if(disposed)return;disposed=true;
      for(const note of [...active]){try{note.oscillator.stop();}catch{}cleanup(note);}
      try{Promise.resolve(context?.close()).catch(()=>{});}catch{}
    }
    return {unlock,play,dispose};
  }
  function createMembershipNotifier({player,onNotice=()=>{}}){
    let active=false,admitted=false,self=null;const roster=new Set();
    function emit(kind,id){player.play(kind);onNotice(kind,id);}
    return {
      begin(sessionId,selfId){roster.clear();active=Boolean(sessionId);admitted=false;self=selfId;},
      admitSelf(ids=[]){if(!active || admitted)return;admitted=true;for(const id of ids)roster.add(id);roster.add(self);emit('enter',self);},
      memberJoined(id){if(!active || !admitted || roster.has(id))return;roster.add(id);emit('enter',id);},
      memberLeft(id){if(!active || !admitted || id===self || !roster.delete(id))return;emit('leave',id);},
      end({explicit=false,reason='error'}={}){if(active && admitted && (explicit || reason==='room-ended'))emit('leave',self);active=false;admitted=false;roster.clear();},
      dispose(){active=false;admitted=false;roster.clear();}
    };
  }
  return {createPlayer,createMembershipNotifier};
});
