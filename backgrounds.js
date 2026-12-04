(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.CamposBackgrounds=api;})(typeof globalThis==='object'?globalThis:this,function(root){
  const OPTIONS=[{id:'gamer',label:'Gamer'},{id:'plain',label:'Minimalista'},{id:'aurora',label:'Aurora'},{id:'grid',label:'Geométrico'},{id:'stars',label:'Estrelas'},{id:'landscape',label:'Montanhas'}];
  const normalize=value=>OPTIONS.some(item=>item.id===value)?value:'gamer';
  function create({account,storage}){
    let owner=null,value='gamer',generation=0,intent=0,queue=Promise.resolve();const listeners=new Set();
    function publish(next){value=normalize(next);if(root.document)root.document.documentElement.dataset.background=value;for(const callback of listeners)callback(value);}
    const unsubscribe=account.subscribe(snapshot=>{
      const next=snapshot.status==='authenticated'?snapshot.userId:'guest';if(owner===next)return;
      owner=next;const version=++generation;intent++;
      if(owner==='guest'){let cached;try{cached=storage?.getItem('campos-background-guest-v1');}catch{}publish(cached);return;}
      publish('gamer');const currentIntent=intent;
      const id=owner;Promise.resolve().then(()=>account.rpc('get_my_background',{}, {expectedUserId:id})).then(result=>{if(version===generation&&currentIntent===intent)publish(result);}).catch(()=>{});
    });
    return {get:()=>value,subscribe(callback){listeners.add(callback);callback(value);return()=>listeners.delete(callback);},async set(next){
      const selected=normalize(next),version=generation,sequence=++intent,id=owner;publish(selected);
      try{if(id==='guest'){if(!storage)throw Error('Storage unavailable');storage.setItem('campos-background-guest-v1',selected);}else{
        const pending=queue.then(()=>{if(version!==generation)throw Error('Account changed');return account.rpc('save_my_background',{background:selected},{expectedUserId:id});});
        queue=pending.catch(()=>{});await pending;
      }return version===generation&&sequence===intent;}catch{return false;}
    },dispose(){generation++;unsubscribe();listeners.clear();}};
  }
  return {OPTIONS,normalize,create};
});
