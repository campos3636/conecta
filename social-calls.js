(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.CamposSocialCalls=api;})(typeof globalThis==='object'?globalThis:this,function(root){
  const services=new WeakMap();
  function get(account){if(!services.has(account))services.set(account,create({account}));return services.get(account);}
  function create({account,schedule=root.setInterval,cancel=root.clearInterval}){
    let owner=null,generation=0,participation=0,session=null,heartbeat=null,poll=null,busy=false,pulsing=null;
    let state={friends:[],actions:[],in_call:false,error:false};const listeners=new Set();
    function emit(){for(const callback of listeners)callback({...state});}
    async function rpc(name,args,id=owner){if(!id)throw Error('AUTH_REQUIRED');return account.rpc(name,args,{expectedUserId:id});}
    async function refresh(){
      if(!owner||busy)return;busy=true;const version=generation;
      try{const result=await rpc('list_social_calls',{});if(version!==generation)return;state={...result,error:false};emit();}
      catch{if(version===generation){state={...state,error:true};emit();}}
      finally{busy=false;}
    }
    async function pulse(){
      if(!session||(!owner&&!session.guest))return false;if(pulsing)return pulsing;
      const current=session,version=generation;
      const pending=(async()=>{try{
        if(current.guest)await account.rpc('social_guest_control',{room_code:current.roomCode,host_secret:current.hostSecret});
        else await rpc('social_heartbeat',{reference:current.reference,room_code:current.roomCode,hosting:current.hosting,host_secret:current.hostSecret||null});
        if(version!==generation||session!==current)return false;state={...state,in_call:!current.guest};emit();return true;
      }catch{return false;}})();
      pulsing=pending;try{return await pending;}finally{if(pulsing===pending)pulsing=null;}
    }
    async function end(internal=false){
      if(!internal)participation++;
      const previous=session,id=owner;session=null;if(heartbeat!==null)cancel(heartbeat);heartbeat=null;pulsing=null;
      state={...state,in_call:false};emit();
      if(previous)try{if(previous.guest)await account.rpc('social_guest_control',{room_code:previous.roomCode,host_secret:previous.hostSecret,closing:true});else if(id)await rpc('social_leave',{reference:previous.reference},id);}catch{}
    }
    const unsubscribe=account.subscribe(snapshot=>{
      const next=snapshot.status==='authenticated'?snapshot.userId:null;
      if(next===owner)return;
      void end();generation++;owner=next;state={friends:[],actions:[],in_call:false,error:false};emit();
      if(poll!==null)cancel(poll);poll=null;
      if(owner){void refresh();poll=schedule(refresh,10000);}
    });
    return {
      subscribe(callback){listeners.add(callback);callback({...state});return()=>listeners.delete(callback);},refresh,
      async begin(value){if(!owner&&!value.hosting)return false;if(session?.reference===value.reference&&session.roomCode===value.roomCode)return pulse();const epoch=++participation;await end(true);if(epoch!==participation||(!owner&&!value.hosting))return false;session={...value,guest:!owner};const current=session;const result=await pulse();if(session!==current)return false;heartbeat=schedule(()=>{void pulse().then(ok=>{if(!ok&&session===current)root.dispatchEvent?.(new Event('campos-social-resync'));});},25000);return result;},
      async admit(reference){const current=session;if(!current?.hosting)return false;await pulse();if(session!==current)return false;if(current.guest)await account.rpc('social_guest_control',{room_code:current.roomCode,host_secret:current.hostSecret,reference});else await rpc('social_admit_member',{room_code:current.roomCode,reference});return true;},
      async remove(reference){const current=session;if(!current?.hosting||!reference)return;if(current.guest)await account.rpc('social_guest_control',{room_code:current.roomCode,host_secret:current.hostSecret,reference,remove:true});else await rpc('social_remove_member',{room_code:current.roomCode,reference});},
      end,
      async send(username,kind){const result=await rpc('social_send',{target_username:username,kind});await refresh();return result;},
      async respond(id,approve){await rpc('social_respond',{action_id:id,approve});await refresh();},
      async join(id){return rpc('social_join',{action_id:id});},
      dispose(){void end();generation++;owner=null;if(poll!==null)cancel(poll);unsubscribe();listeners.clear();}
    };
  }
  function mount({container,account}){
    const service=get(account),doc=container.ownerDocument;
    let generation=0,owner=null,destroyed=false;
    const el=(tag,text)=>{const node=doc.createElement(tag);if(text)node.textContent=text;return node;};
    const status=el('p');status.className='social-inbox-status';status.setAttribute('role','status');
    const content=el('div');container.append(el('h3','Amigos em chamada'),status,content);
    const messages={INVALID_ACTION:'Esse convite não está mais disponível. Atualize a lista.',RATE_LIMITED:'Muitos pedidos. Aguarde um pouco.',AUTH_REQUIRED:'Entre em uma conta para encontrar seus amigos.'};
    async function act(action){const version=generation;try{await action();if(version===generation&&!destroyed)status.textContent='Tudo certo!';}catch(error){if(version===generation&&!destroyed)status.textContent=messages[error?.code]||'Não foi possível concluir. Tente novamente.';}}
    function button(label,action){const node=el('button',label);node.type='button';node.onclick=()=>act(action);return node;}
    function row(profile,text){const node=el('div');node.className='social-row';const name=el('p',profile?.displayName||'Amigo');name.append(el('small','@'+(profile?.username||'usuário')+' · '+text));node.append(name);return node;}
    async function join(id){
      if(root.document?.getElementById('meeting')?.hidden===false && !root.confirm('Sair da chamada atual para entrar com seu amigo?'))return;
      const version=generation,result=await service.join(id);if(version!==generation||destroyed)return;
      if(!/^[a-z0-9]{1,32}$/.test(result?.room_code)||!/^[0-9a-f-]{36}$/i.test(result?.ticket))throw Error('Invalid invitation');
      root.dispatchEvent(new Event('campos-before-social-join'));
      await service.end();
      const url=new URL('sala.html',root.location.href);url.searchParams.set('sala',result.room_code);url.searchParams.set('social',result.ticket);root.location.assign(url.href);
    }
    const unsubscribe=service.subscribe(state=>{
      if(destroyed)return;content.replaceChildren();
      const pending=(state.actions||[]).filter(action=>action.can_join||(action.incoming&&action.state==='pending'));
      root.dispatchEvent?.(new CustomEvent('campos-social-inbox',{detail:{count:pending.length}}));
      status.textContent=!owner?'Entre na sua conta para ver amigos e convites.':state.error?'Amigos indisponíveis agora. A chamada continua normalmente.':'Só seus amigos aceitos podem ver que você está em chamada.';
      if(!owner)return;
      for(const action of state.actions||[]){
        const text=action.can_join?'Convite pronto para entrar':action.incoming?'Quer entrar com você':'Pedido enviado · aguardando resposta';
        const node=row(action.profile,text);
        if(action.can_join)node.append(button('Entrar na chamada',()=>join(action.id)));
        if(action.incoming&&action.kind==='request'&&action.state==='pending')node.append(button('Permitir entrada',()=>service.respond(action.id,true)));
        if(action.incoming&&action.state==='pending')node.append(button('Recusar',()=>service.respond(action.id,false)));
        content.append(node);
      }
      if(!(state.friends||[]).length)content.append(el('p','Adicione um amigo abaixo para começar.'));
      for(const friend of state.friends||[]){
        const node=row(friend.profile,friend.in_call?'Em chamada':'Fora de chamada');
        if(friend.in_call)node.querySelector('small').className='social-live';
        if(friend.in_call&&!state.in_call)node.append(button('Pedir para entrar',()=>service.send(friend.profile.username,'request')));
        if(state.in_call)node.append(button('Convidar para chamada',()=>service.send(friend.profile.username,'invite')));
        content.append(node);
      }
    });
    const unsubscribeAccount=account.subscribe(snapshot=>{const next=snapshot.status==='authenticated'?snapshot.userId:null;if(next!==owner){owner=next;generation++;void service.refresh();}});
    return {refresh:service.refresh,destroy(){destroyed=true;generation++;unsubscribe();unsubscribeAccount();container.replaceChildren();}};
  }
  return {create,get,mount};
});
