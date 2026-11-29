const {test}=require('node:test');
const assert=require('node:assert/strict');
let quality={};try{quality=require('../connection-quality.js');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
test('quality thresholds are honest about RTT, loss, jitter and unavailable values',()=>{
  for(const [rttMs,state] of [[150,'good'],[151,'attention'],[300,'attention'],[301,'poor'],[null,'unavailable'],[NaN,'unavailable'],[Infinity,'unavailable'],[-1,'unavailable']])assert.equal(quality.classify({rttMs}),state);
  assert.equal(quality.classify({lossPercent:1.01}),'attention');assert.equal(quality.classify({lossPercent:5.01}),'poor');
  assert.equal(quality.classify({jitterMs:30.01}),'attention');assert.equal(quality.classify({jitterMs:60.01}),'poor');
  assert.equal(quality.classify({lossPercent:0,jitterMs:0}),'unavailable');
});
test('quality summary never calls an incomplete group good',()=>{
  assert.equal(quality.summarize([]).state,'waiting');
  assert.equal(quality.summarize([{state:'good',rttMs:42},{state:'unavailable',rttMs:null}]).state,'partial');
  assert.equal(quality.summarize([{state:'good',rttMs:42},{state:'poor',rttMs:400}]).state,'poor');
});
