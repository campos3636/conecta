const {test}=require('node:test');
const assert=require('node:assert/strict');
let notifications={};
try {notifications=require('../call-notifications.js');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
function fixture(state='running'){
  const notes=[],gains=[],localConnections=[],senderConnections=[];
  let blocked=0,closed=0;
  const preferences={soundsEnabled:true,soundVolume:100};
  const context={state,currentTime:10,destination:{local:true},
    createOscillator(){const note={frequency:{setValueAtTime(value,time){note.hz=value;note.at=time;}},connect(target){if(target?.sender)senderConnections.push(target);},start(time){note.startAt=time;},stop(time){note.stopAt=time;},disconnect(){note.disconnected=true;},type:null};notes.push(note);return note;},
    createGain(){const values=[];const gain={gain:{setValueAtTime(value,time){values.push({value,time});},linearRampToValueAtTime(value,time){values.push({value,time});}},connect(target){localConnections.push(target);},disconnect(){gain.disconnected=true;},values};gains.push(gain);return gain;},
    async resume(){context.state='running';},async close(){closed++;context.state='closed';}
  };
  function create(){assert.equal(typeof notifications.createPlayer,'function');return notifications.createPlayer({getPreferences:()=>preferences,createContext:()=>context,onBlocked:()=>blocked++});}
  return {create,notes,gains,context,preferences,localConnections,senderConnections,get blocked(){return blocked;},get closed(){return closed;}};
}
test('notification player: disabled or zero-volume preferences never schedule notes',async()=>{
  const h=fixture(),player=h.create();await player.unlock();
  h.preferences.soundsEnabled=false;assert.equal(player.play('enter'),false);
  h.preferences.soundsEnabled=true;h.preferences.soundVolume=0;assert.equal(player.play('leave'),false);
  assert.equal(h.notes.length,0);player.dispose();
});
test('notification player: distinct short cues use capped gain and only the local output',async()=>{
  const h=fixture(),player=h.create();await player.unlock();
  assert.equal(player.play('enter'),true);assert.equal(player.play('leave'),true);
  assert.deepEqual(h.notes.map(note=>note.hz),[660,880,660,440]);
  for(const note of h.notes){assert.equal(note.type,'sine');assert.ok(note.stopAt-note.startAt<=0.175);assert.ok(note.stopAt<=10.35);}
  for(const gain of h.gains)for(const event of gain.values)assert.ok(event.value>=0 && event.value<=0.12);
  assert.ok(h.localConnections.every(target=>target===h.context.destination));
  assert.equal(h.senderConnections.length,0);
  player.dispose();
});
test('notification player: blocked playback notifies once and unlocking never replays a backlog',async()=>{
  const h=fixture('suspended'),player=h.create();
  assert.equal(player.play('enter'),false);assert.equal(player.play('leave'),false);
  assert.equal(h.blocked,1);assert.equal(h.notes.length,0);
  assert.equal(await player.unlock(),true);
  const eventsAfterUnlock=h.notes.length;assert.equal(eventsAfterUnlock,0);
  assert.equal(player.play('enter'),true);player.dispose();
});
test('notification player: rejected unlock is contained and dispose stops pending oscillators',async()=>{
  const h=fixture('suspended'),player=h.create();
  h.context.resume=async()=>{throw new Error('autoplay');};
  assert.equal(await player.unlock(),false);assert.equal(h.blocked,1);
  h.context.state='running';assert.equal(player.play('enter'),true);
  player.dispose();
  assert.ok(h.notes.every(note=>note.disconnected));
  assert.equal(h.closed,1);
  assert.equal(player.play('leave'),false);assert.equal(await player.unlock(),false);
});
