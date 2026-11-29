const {test}=require('node:test');
const assert=require('node:assert/strict');
const api=require('../call-notifications.js');
test('membership cues deduplicate initial roster, arrivals, departures and session endings',()=>{
  const events=[];
  const notifier=api.createMembershipNotifier({player:{play:kind=>events.push(kind)},onNotice:()=>{}});
  notifier.begin('session','self');notifier.admitSelf(['self','a','b']);notifier.admitSelf(['self','a','b']);
  assert.deepEqual(events,['enter']);
  notifier.memberJoined('c');notifier.memberJoined('c');notifier.memberLeft('c');notifier.memberLeft('c');
  assert.deepEqual(events,['enter','enter','leave']);
  notifier.end({reason:'room-ended'});notifier.end({reason:'room-ended'});
  assert.deepEqual(events,['enter','enter','leave','leave']);
  notifier.begin('cancelled','self');notifier.end({reason:'cancelled'});
  assert.equal(events.length,4);
});
