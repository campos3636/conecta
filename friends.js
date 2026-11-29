(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports)module.exports=api;
  else root.CamposFriends=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function failure(code){return Object.assign(new Error(code),{code});}
  function username(value){
    const normalized=typeof value==='string'?value.trim().replace(/^@/,'').toLowerCase():'';
    if(!/^[a-z0-9_]{3,24}$/.test(normalized))throw failure('INVALID_USERNAME');
    return normalized;
  }
  function create({account}){
    async function invoke(name,args){
      const owner=account.getSnapshot();
      if(owner.status!=='authenticated' || !owner.userId)throw failure('AUTH_REQUIRED');
      const result=await account.rpc(name,args,{expectedUserId:owner.userId});
      const current=account.getSnapshot();
      if(current.status!=='authenticated' || current.userId!==owner.userId)throw failure('ACCOUNT_CHANGED');
      return result;
    }
    return {
      async search(value){return invoke('find_profile',{username:username(value)});},
      async list(){return invoke('list_my_friends',{});},
      async request(value){return invoke('request_friend',{target_username:username(value)});},
      async respond(id,action){
        if(typeof id!=='string' || !UUID.test(id) || !['accept','decline','cancel','remove'].includes(action))throw failure('INVALID_ACTION');
        return invoke('respond_friend',{relationship_id:id,action});
      }
    };
  }
  function mount({container,account}) {
    const service=create({account}),doc=container.ownerDocument;
    let generation=0,disposed=false,owner=null,revision=0;
    function element(tag,text) {const node=doc.createElement(tag);if(text)node.textContent=text;return node;}
    function button(text,action) {const node=element('button',text);node.type='button';node.addEventListener('click',action);return node;}
    const title=element('h3','Amigos');
    const form=element('form');
    const label=element('label','Buscar @usuário exato');label.htmlFor='friend-search';
    const input=element('input');input.id='friend-search';input.maxLength=25;input.autocomplete='off';
    const searchButton=element('button','Buscar usuário');searchButton.type='submit';
    form.append(label,input,searchButton);
    const status=element('p');status.setAttribute('role','status');
    const results=element('div'),lists=element('div');
    const refreshButton=button('Atualizar amigos',()=>refresh());
    container.append(title,form,refreshButton,status,results,lists);
    const messages={COOLDOWN:'Aguarde 24 horas antes de enviar outro pedido.',RATE_LIMITED:'Limite de pedidos atingido. Tente mais tarde.',INVALID_USERNAME:'Informe um @usuário exato, sem e-mail.',INVALID_ACTION:'Essa ação não está disponível.',AUTH_REQUIRED:'Entre em uma conta confirmada para usar amigos.'};
    const current=version=>!disposed && version===generation;
    function report(error){status.textContent=messages[error?.code] || 'Não foi possível carregar amigos. A chamada continua normalmente.';}
    async function act(action){
      const version=generation;
      try{await action();if(!current(version))return;status.textContent='Atualizado.';await refresh();}
      catch(error){if(current(version))report(error);}
    }
    function row(entry,actions){
      const node=element('div'),profile=entry.profile;
      node.append(element('p',(profile?.displayName || 'Participante')+' · @'+(profile?.username || 'indisponível')));
      for(const [label,action] of actions)node.append(button(label,()=>act(()=>service.respond(entry.relationship_id,action))));
      return node;
    }
    async function refresh(){
      if(disposed || !owner)return;
      const version=generation,request=++revision;
      status.textContent='Carregando amigos…';
      try{
        const data=await service.list();if(!current(version) || request!==revision)return;
        lists.replaceChildren();
        for(const [key,title,actions] of [
          ['incoming','Pedidos recebidos',[['Aceitar pedido','accept'],['Recusar pedido','decline']]],
          ['outgoing','Pedidos enviados',[['Cancelar pedido','cancel']]],
          ['friends','Seus amigos',[['Remover amigo','remove']]]
        ]){
          const section=element('section');section.append(element('h4',title));
          const entries=Array.isArray(data?.[key])?data[key]:[];
          if(!entries.length)section.append(element('p','Nenhum por enquanto.'));
          for(const entry of entries)section.append(row(entry,actions));lists.append(section);
        }
        status.textContent='Lista atualizada.';
      }catch(error){if(current(version) && request===revision)report(error);}
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();const version=generation;results.replaceChildren();
      try{
        const profile=await service.search(input.value);if(!current(version))return;
        if(!profile){status.textContent='Usuário não encontrado.';return;}
        results.append(element('p',profile.displayName+' · @'+profile.username));
        if(profile.id!==owner)results.append(button('Enviar pedido',()=>act(()=>service.request(profile.username))));
      }catch(error){if(current(version))report(error);}
    });
    const unsubscribe=account.subscribe(snapshot=>{
      const next=snapshot.status==='authenticated'?snapshot.userId:null;
      if(next===owner)return;
      owner=next;generation++;results.replaceChildren();lists.replaceChildren();input.value='';
      input.disabled=searchButton.disabled=refreshButton.disabled=!owner;
      if(owner)void refresh();else status.textContent=messages.AUTH_REQUIRED;
    });
    return {refresh,destroy(){disposed=true;generation++;unsubscribe();container.replaceChildren();}};
  }
  return {create,mount};
});
