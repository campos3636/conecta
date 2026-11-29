(function(root,factory){const api=factory();if(typeof module==='object' && module.exports)module.exports=api;else root.CamposConnectionQuality=api;})(typeof globalThis==='object'?globalThis:this,function(){
  const valid=value=>typeof value==='number' && Number.isFinite(value) && value>=0;
  function classify({rttMs,lossPercent,jitterMs}={}){
    if((valid(rttMs)&&rttMs>300)||(valid(lossPercent)&&lossPercent>5)||(valid(jitterMs)&&jitterMs>60))return 'poor';
    if((valid(rttMs)&&rttMs>150)||(valid(lossPercent)&&lossPercent>1)||(valid(jitterMs)&&jitterMs>30))return 'attention';
    return valid(rttMs)?'good':'unavailable';
  }
  function summarize(values){
    const total=values.length,measured=values.filter(value=>valid(value.rttMs)).length;
    const state=!total?'waiting':values.some(value=>['poor','disconnected'].includes(value.state))?'poor':values.some(value=>value.state==='attention')?'attention':measured<total?'partial':'good';
    return {state,rttMs:measured?Math.max(...values.filter(value=>valid(value.rttMs)).map(value=>value.rttMs)):null,measured,total};
  }
  function createMonitor({link,clock=()=>Date.now(),onUpdate=()=>{},setInterval:schedule=setInterval,clearInterval:cancel=clearInterval}){
    let snapshot={state:'measuring',rttMs:null,lossPercent:null,jitterMs:null,source:null,updatedAt:null};
    let timer=null,disposed=false,busy=false,baseline=null,revision=null,freshAt=0;const samples=[];
    function publish(value){if(disposed)return;snapshot=value;onUpdate({...snapshot});}
    async function update(){
      if(disposed || busy)return;busy=true;
      try{
        const raw=await link.connectionStats();if(disposed)return;
        if(['closed','failed','disconnected'].includes(raw.connection)){samples.length=0;baseline=null;publish({state:'disconnected',rttMs:null,lossPercent:null,jitterMs:null,source:null,updatedAt:clock()});return;}
        let rttMs=raw.rttMs,source=raw.rttSource;
        if(raw.rttRevision && raw.rttRevision!==revision){revision=raw.rttRevision;freshAt=clock();}
        if(!valid(rttMs) || !raw.rttRevision || clock()-freshAt>20000){rttMs=await link.probeRTT();source=valid(rttMs)?'datachannel':null;}
        if(disposed)return;
        let lossPercent=null;
        if(baseline && raw.rtpCounterKey===baseline.rtpCounterKey && valid(raw.packetsReceived) && valid(raw.packetsLost) && raw.packetsReceived>=baseline.packetsReceived && raw.packetsLost>=baseline.packetsLost){
          const received=raw.packetsReceived-baseline.packetsReceived,lost=raw.packetsLost-baseline.packetsLost;
          if(received+lost>0)lossPercent=100*lost/(received+lost);
        }
        baseline=valid(raw.packetsReceived)&&valid(raw.packetsLost)?raw:null;
        if(valid(rttMs)){samples.push(rttMs);if(samples.length>5)samples.shift();const sorted=[...samples].sort((a,b)=>a-b);rttMs=sorted[Math.floor(sorted.length/2)];}else{samples.length=0;rttMs=null;}
        const jitterMs=valid(raw.jitterMs)?raw.jitterMs:null;
        publish({state:classify({rttMs,lossPercent,jitterMs}),rttMs,lossPercent,jitterMs,source,updatedAt:clock()});
      }catch{publish({state:'unavailable',rttMs:null,lossPercent:null,jitterMs:null,source:null,updatedAt:clock()});}
      finally{busy=false;}
    }
    return {start(){if(disposed||timer!==null)return;void update();timer=schedule(update,2000);},getSnapshot:()=>({...snapshot}),dispose(){disposed=true;if(timer!==null)cancel(timer);timer=null;}};
  }
  return {classify,summarize,createMonitor};
});
