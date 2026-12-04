(function(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CamposAccountUI = api;
})(typeof globalThis === 'object' ? globalThis : this, function(root) {
  const AVATARS = [
    {id:'gamepad', icon:'🎮', name:'Controle'}, {id:'headset', icon:'🎧', name:'Fone'},
    {id:'fox', icon:'🦊', name:'Raposa'}, {id:'cat', icon:'🐱', name:'Gato'},
    {id:'robot', icon:'🤖', name:'Robô'}, {id:'rocket', icon:'🚀', name:'Foguete'},
    {id:'ghost', icon:'👻', name:'Fantasma'}, {id:'panda', icon:'🐼', name:'Panda'}
  ];
  const MESSAGES = {
    INVALID_CREDENTIALS:'E-mail ou senha incorretos.',
    CONFIRM_EMAIL:'Confirme seu e-mail antes de entrar.',
    WEAK_PASSWORD:'Use uma senha com pelo menos 8 caracteres.',
    USERNAME_TAKEN:'Esse @usuário já está em uso.',
    RATE_LIMITED:'Muitas tentativas. Aguarde um pouco e tente novamente.',
    INVALID_PROFILE:'Confira nome, @usuário e e-mail.',
    INVALID_USERNAME:'Use de 3 a 24 letras minúsculas, números ou _ no @usuário.',
    INVALID_PREFERENCES:'Essa combinação de preferências não é válida.',
    AUTH_REQUIRED:'Sua sessão expirou. Entre novamente.',
    ACCOUNT_CHANGED:'A conta mudou. Reabra o painel e tente de novo.',
    REQUEST_FAILED:'Não foi possível concluir agora. Tente novamente.',
    NOT_CONFIGURED:'As contas ainda não estão configuradas neste site.'
  };

  function node(tag, attributes = {}, children = []) {
    const element = root.document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (name === 'text') element.textContent = value;
      else if (name === 'class') element.className = value;
      else if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
      else element.setAttribute(name, value);
    }
    for (const child of [].concat(children)) if (child) element.append(child);
    return element;
  }

  function mount({account, preferences, loginPage = false, beforeSignOut = async () => {}, onPublicProfileChanged = () => {}} = {}) {
    const doc = root.document;
    if (!doc || !account || !preferences) return {destroy(){}};
    const header = doc.querySelector('header') || doc.body;
    const trigger = node('button', {type:'button', id:'account-open', class:'account-trigger', 'aria-expanded':'false', 'aria-controls':'account-panel', text:'⚙ Configurações'});
    const loginLink = node('a', {id:'login-link',class:'header-login',href:'login.html',text:'Entrar / Criar conta'});
    const friendsTrigger = node('button', {type:'button',id:'friends-open',class:'account-trigger','aria-expanded':'false','aria-controls':'friends-panel',text:'♧ Amigos'});
    const navigation=node('nav',{class:'header-actions','aria-label':'Sua conta'},[friendsTrigger,trigger,loginLink]);
    if(!loginPage)header.append(navigation);
    loginLink.addEventListener('click',()=>{if(doc.getElementById('meeting')?.hidden===false){loginLink.target='_blank';loginLink.rel='noopener';}});

    const panel = node('section', {id:'account-panel', class:'account-panel', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'account-title', hidden:''});
    const title = node('h2', {id:'account-title', text:'Seu espaço, do seu jeito'});
    const closeButton = node('button', {type:'button', id:'account-close', class:'small', 'aria-label':'Fechar painel da conta', text:'Fechar'});
    const status = node('p', {id:'account-status', class:'account-status', role:'status', text:'Convidado — preferências salvas neste dispositivo.'});
    const note = node('p', {id:'account-note', class:'account-status', hidden:'', text:''});
    const saveState = node('p', {id:'account-save-state', class:'account-save-state', role:'status', 'aria-live':'polite', text:''});

    const themeGrid = node('div', {class:'theme-grid', role:'group', 'aria-label':'Cor do tema'});
    const themeButtons = new Map();
    for (const theme of root.CamposPreferences?.THEMES || []) {
      const button = node('button', {type:'button', class:'theme-choice', 'data-theme-choice':theme.id, 'aria-pressed':'false', text:theme.label});
      button.addEventListener('click', () => { preferences.set({theme:theme.id}); });
      themeButtons.set(theme.id, button);
      themeGrid.append(button);
    }
    const themes = node('section', {class:'account-section'}, [node('h3', {text:'Cor do tema'}), themeGrid]);
    const backgroundGrid=node('div',{class:'background-grid','aria-label':'Escolha o fundo'});
    const backgrounds=node('section',{class:'account-section'},[node('h3',{text:'Um fundo para cada momento'}),node('p',{class:'account-status',text:'Escolha um cenário. A cor do tema continua independente.'}),backgroundGrid]);
    let backgroundStorage;try{backgroundStorage=root.localStorage;}catch{}
    const backgroundStore=root.CamposBackgrounds?.create({account,storage:backgroundStorage});
    const backgroundButtons=new Map();
    for(const background of root.CamposBackgrounds?.OPTIONS||[]){
      const button=node('button',{type:'button',class:'background-choice','data-background-choice':background.id,'aria-pressed':'false'},[node('span',{class:'background-preview','data-background':background.id}),node('span',{text:background.label})]);
      button.addEventListener('click',async()=>{const saved=await backgroundStore.set(background.id);message(saved?'Fundo salvo.':'Fundo aplicado, mas não foi possível salvar.');});
      backgroundButtons.set(background.id,button);backgroundGrid.append(button);
    }
    const unsubscribeBackground=backgroundStore?.subscribe(value=>{for(const [id,button] of backgroundButtons)button.setAttribute('aria-pressed',String(id===value));});

    const sounds = node('input', {type:'checkbox', id:'sounds-enabled'});
    const volume = node('input', {type:'range', id:'sound-volume', min:'0', max:'100', step:'1', 'aria-label':'Volume dos avisos'});
    const volumeValue = node('span', {id:'sound-volume-value', class:'account-value', text:'50%'});
    sounds.addEventListener('change', () => preferences.set({soundsEnabled:sounds.checked}));
    volume.addEventListener('input', () => { volumeValue.textContent = volume.value + '%'; });
    volume.addEventListener('change', () => preferences.set({soundVolume:Number(volume.value)}));
    const soundsSection = node('section', {class:'account-section'}, [
      node('h3', {text:'Sons de entrada e saída'}),
      node('label', {class:'account-check'}, [sounds, node('span', {text:'Avisar quando alguém entrar ou sair'})]),
      node('label', {for:'sound-volume', text:'Volume dos avisos'}),
      node('div', {class:'account-volume'}, [volume, volumeValue])
    ]);

    function field(id, type, label, attributes = {}) {
      const input = node('input', {id, type, ...attributes});
      return {input, wrapper:node('label', {for:id}, [node('span', {text:label}), input])};
    }
    function form(id, fields, buttonText) {
      const submit = node('button', {type:'submit', class:'primary', text:buttonText});
      const element = node('form', {id, class:'account-form'}, [...fields.map(item => item.wrapper), submit]);
      return {element, submit, fields};
    }

    const email = field('account-email', 'email', 'E-mail', {autocomplete:'email', required:''});
    const password = field('account-password', 'password', 'Senha', {autocomplete:'current-password', required:''});
    const signIn = form('account-signin', [email, password], 'Entrar');
    const forgot = node('button', {type:'button', id:'account-forgot', class:'small', text:'Esqueci a senha'});
    signIn.element.append(forgot);

    const signupEmail = field('account-signup-email', 'email', 'E-mail', {autocomplete:'email', required:''});
    const signupPassword = field('account-signup-password', 'password', 'Senha (mínimo 8)', {autocomplete:'new-password', required:''});
    const signupUsername = field('account-signup-username', 'text', '@usuário', {autocomplete:'username', maxlength:'24', required:''});
    const signupDisplay = field('account-signup-display', 'text', 'Nome exibido', {autocomplete:'name', maxlength:'30', required:''});
    const signUp = form('account-signup', [signupEmail, signupPassword, signupUsername, signupDisplay], 'Criar conta');

    const recoverEmail = field('account-recover-email', 'email', 'E-mail da conta', {autocomplete:'email', required:''});
    const recover = form('account-recover', [recoverEmail], 'Enviar recuperação');
    recover.element.hidden = true;

    const newPassword = field('account-new-password', 'password', 'Nova senha', {autocomplete:'new-password', required:''});
    const reset = form('account-reset', [newPassword], 'Salvar nova senha');
    reset.element.hidden = true;

    const guest = node('section', {id:'account-guest', class:'account-section'}, [
      node('h3', {text:'Entrar ou criar conta'}),
      signIn.element,
      node('div', {class:'account-divider', text:'ou'}),
      signUp.element,
      recover.element
    ]);
    const loginTabs=node('div',{class:'login-tabs'},[]);
    const loginTab=node('button',{type:'button',text:'Entrar','aria-pressed':'true'});
    const signupTab=node('button',{type:'button',text:'Criar conta','aria-pressed':'false'});
    function loginMode(signup){signIn.element.hidden=signup;signUp.element.hidden=!signup;recover.element.hidden=true;loginTab.setAttribute('aria-pressed',String(!signup));signupTab.setAttribute('aria-pressed',String(signup));}
    loginTab.onclick=()=>loginMode(false);signupTab.onclick=()=>loginMode(true);loginTabs.append(loginTab,signupTab);
    guest.prepend(loginTabs);guest.querySelector('h3').hidden=true;guest.querySelector('.account-divider').hidden=true;
    loginMode(false);

    const profileDisplay = field('account-display', 'text', 'Nome exibido', {maxlength:'30', required:''});
    const profileUsername = field('account-username', 'text', '@usuário', {maxlength:'24', required:''});
    const avatarGrid = node('div', {class:'avatar-picker account-avatars', role:'group', 'aria-label':'Ícone do perfil'});
    const avatarButtons = new Map();
    for (const avatar of AVATARS) {
      const button = node('button', {type:'button', class:'avatar-choice', 'data-avatar-choice':avatar.id, 'aria-label':avatar.name, title:avatar.name, 'aria-pressed':'false', text:avatar.icon});
      button.addEventListener('click', () => selectAvatar(avatar.id));
      avatarButtons.set(avatar.id, button);
      avatarGrid.append(button);
    }
    const saveProfileButton = node('button', {type:'submit', class:'primary', text:'Salvar perfil'});
    const profileForm = node('form', {id:'account-profile-form', class:'account-form'}, [profileDisplay.wrapper, profileUsername.wrapper, avatarGrid, saveProfileButton]);
    const signOut = node('button', {type:'button', id:'account-signout', class:'danger', text:'Sair da conta'});
    const photo = node('img', {id:'profile-photo', alt:'Foto do perfil', hidden:'', width:'96', height:'96'});
    const photoFallback = node('div', {id:'profile-photo-fallback', text:'🦊'});
    const photoInput = node('input', {id:'profile-photo-input', type:'file', accept:'image/jpeg,image/png,image/webp', 'aria-label':'Escolher foto do perfil'});
    const photoRemove = node('button', {id:'profile-photo-remove', type:'button', class:'small', text:'Remover foto'});
    const photoSection = node('section', {class:'account-section'}, [node('h3', {text:'Foto do perfil'}), node('p', {text:'Sua foto é pública. JPEG, PNG ou WebP, até 5 MiB.'}), photo, photoFallback, photoInput, photoRemove]);
    photo.addEventListener('error', () => { photo.hidden = true; photoFallback.hidden = false; });
    function renderPhoto(publicProfile) {
      photoFallback.textContent = AVATARS.find(item => item.id === publicProfile?.avatar)?.icon || '🎮';
      const url = root.CamposProfileImage?.avatarURL(root.CAMPOS_ACCOUNTS_CONFIG, publicProfile?.avatarPath);
      photo.hidden = !url; photoFallback.hidden = Boolean(url); photoRemove.disabled = !url;
      if (url) { if (photo.getAttribute('src') !== url) photo.src = url; }
      else photo.removeAttribute('src');
    }
    let photoBusy = false;
    async function changePhoto(removing) {
      if (photoBusy) return;
      const owner = account.getSnapshot().userId;
      const file = photoInput.files?.[0];
      if (!removing && !file) return;
      photoBusy = true; photoInput.disabled = true; photoRemove.disabled = true;
      message('Salvando foto…');
      try {
        const api = root.CamposProfileImage;
        const saved = removing ? await api.removeAvatar({account,expectedUserId:owner}) : await api.replaceAvatar({account,file,expectedUserId:owner});
        if (account.getSnapshot().userId !== owner) return;
        renderPhoto(saved); onPublicProfileChanged(saved); message(removing ? 'Foto removida.' : 'Foto salva.');
      } catch (error) {
        if (account.getSnapshot().userId === owner) message(MESSAGES[error?.code] || 'Não foi possível salvar a foto. Use JPEG, PNG ou WebP sem animação, até 5 MiB.');
      } finally {
        photoBusy = false; photoInput.disabled = false; photoInput.value = '';
        photoRemove.disabled = !account.getSnapshot().profile?.avatarPath;
      }
    }
    photoInput.addEventListener('change', () => changePhoto(false));
    photoRemove.addEventListener('click', () => changePhoto(true));
    const passwordSection = node('section', {class:'account-section'}, [node('h3', {text:'Alterar senha'}), reset.element]);
    const profile = node('section', {id:'account-profile', class:'account-section', hidden:''}, [node('h3', {text:'Perfil público'}), photoSection, profileForm, passwordSection, signOut]);

    const guestLogin=node('p',{class:'account-status'},[node('span',{text:'Entre para editar seu perfil e salvar em outros dispositivos. '}),node('a',{href:'login.html',text:'Entrar na conta'})]);
    panel.append(node('div', {class:'account-head'}, [title, closeButton]), status, note, themes, backgrounds, soundsSection, saveState, guestLogin, profile);
    doc.body.append(panel);
    if(loginPage){
      const rootElement=doc.getElementById('login-root');
      const success=node('div',{id:'login-success',hidden:''},[node('h3',{text:'Você está conectado!'}),node('p',{text:'Seu perfil está pronto. Volte para encontrar seus amigos e entrar numa chamada.'}),node('a',{class:'header-login',href:'index.html',text:'Ir para as chamadas'})]);
      rootElement.append(status,note,guest,success);
      const recovery=node('section',{id:'login-recovery',hidden:''},[node('h3',{text:'Defina sua nova senha'}),reset.element]);rootElement.append(recovery);
    }
    const friendsContainer = node('section', {class:'account-section', id:'account-friends'});
    const friendsPanel=node('section',{id:'friends-panel',class:'account-panel friends-dialog',role:'dialog','aria-modal':'true','aria-labelledby':'friends-title',hidden:''});
    const friendsClose=node('button',{type:'button',class:'small','aria-label':'Fechar amigos',text:'Fechar'});
    const friendsNotice=node('p',{class:'account-status',text:'Sua galera, em um só lugar. Convites aparecem aqui enquanto o site estiver aberto.'});
    const socialContainer=node('section',{id:'social-calls',class:'social-calls'});
    friendsPanel.append(node('div',{class:'account-head'},[node('h2',{id:'friends-title',text:'Vamos conversar?'}),friendsClose]),friendsNotice,socialContainer,friendsContainer);doc.body.append(friendsPanel);
    const friendsUI = root.CamposFriends?.mount({container:friendsContainer,account});
    const socialUI = root.CamposSocialCalls?.mount({container:socialContainer,account});
    const onInbox=event=>{const count=event.detail?.count||0;friendsTrigger.textContent=count?'♧ Amigos · '+count:'♧ Amigos';friendsTrigger.setAttribute('aria-label',count?'Amigos, '+count+' convites ou pedidos':'Amigos');};
    root.addEventListener?.('campos-social-inbox',onInbox);
    let friendsLastFocus=null;
    function closeFriends(){if(friendsPanel.hidden)return;friendsPanel.hidden=true;friendsTrigger.setAttribute('aria-expanded','false');(friendsLastFocus?.isConnected?friendsLastFocus:friendsTrigger).focus();}
    friendsTrigger.onclick=()=>{if(!panel.hidden)close();friendsLastFocus=doc.activeElement;friendsPanel.hidden=false;friendsTrigger.setAttribute('aria-expanded','true');void friendsUI?.refresh();void socialUI?.refresh();friendsClose.focus();};
    friendsClose.onclick=closeFriends;

    let lastFocus = null, renderedUserId = null, chosenAvatar = 'gamepad';

    function selectAvatar(id) {
      chosenAvatar = avatarButtons.has(id) ? id : 'gamepad';
      for (const [avatarId, button] of avatarButtons) button.setAttribute('aria-pressed', String(avatarId === chosenAvatar));
    }
    function message(text) { note.textContent = text || ''; note.hidden = !text; }
    function open() {
      if (!panel.hidden) return;
      closeFriends();
      lastFocus = doc.activeElement;
      panel.hidden = false;
      void friendsUI?.refresh();
      trigger.setAttribute('aria-expanded','true');
      const first = focusables()[0];
      first?.focus();
    }
    function close() {
      if (panel.hidden) return;
      panel.hidden = true;
      trigger.setAttribute('aria-expanded','false');
      (lastFocus?.isConnected ? lastFocus : trigger).focus();
    }
    function focusables() {
      const activePanel=friendsPanel.hidden?panel:friendsPanel;
      return [...activePanel.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
        .filter(element => !element.disabled && !element.hidden && element.offsetParent !== null);
    }
    function onKeydown(event) {
      if (panel.hidden && friendsPanel.hidden) return;
      if (event.key === 'Escape') { event.preventDefault(); if(!friendsPanel.hidden)closeFriends();else close(); return; }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    trigger.addEventListener('click', () => panel.hidden ? open() : close());
    closeButton.addEventListener('click', close);
    doc.addEventListener('keydown', onKeydown);

    signIn.element.addEventListener('submit', async event => {
      event.preventDefault(); message('');
      signIn.submit.disabled = true;
      try { await account.signIn({email:email.input.value,password:password.input.value}); password.input.value = ''; }
      catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
      finally { signIn.submit.disabled = false; }
    });
    signUp.element.addEventListener('submit', async event => {
      event.preventDefault(); message('');
      signUp.submit.disabled = true;
      try {
        const result = await account.signUp({email:signupEmail.input.value,password:signupPassword.input.value,username:signupUsername.input.value,displayName:signupDisplay.input.value});
        if (result?.confirmationRequired) { message('Confira seu e-mail para confirmar a conta.'); signUp.element.reset(); }
      } catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
      finally { signUp.submit.disabled = false; }
    });
    forgot.addEventListener('click', () => {
      signIn.element.hidden = true; signUp.element.hidden = true; recover.element.hidden = false;
      recoverEmail.input.focus();
    });
    recover.element.addEventListener('submit', async event => {
      event.preventDefault(); message('');
      recover.submit.disabled = true;
      try { await account.requestPasswordReset(recoverEmail.input.value); message('Se existir uma conta com esse e-mail, enviamos as instruções.'); }
      catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
      finally { recover.submit.disabled = false; }
    });
    reset.element.addEventListener('submit', async event => {
      event.preventDefault(); message('');
      reset.submit.disabled = true;
      try { await account.finishPasswordReset(newPassword.input.value); newPassword.input.value = ''; message('Senha atualizada.'); }
      catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
      finally { reset.submit.disabled = false; }
    });
    profileForm.addEventListener('submit', async event => {
      event.preventDefault(); message('');
      saveProfileButton.disabled = true;
      try {
        const saved = await account.saveProfile({displayName:profileDisplay.input.value,username:profileUsername.input.value,avatar:chosenAvatar},{expectedUserId:account.getSnapshot().userId});
        message('Perfil salvo.'); onPublicProfileChanged(saved);
      } catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
      finally { saveProfileButton.disabled = false; }
    });
    signOut.addEventListener('click', async () => {
      message('');
      try { await beforeSignOut(); await account.signOut(); }
      catch (error) { message(MESSAGES[error?.code] || MESSAGES.REQUEST_FAILED); }
    });

    const unsubscribePreferences = preferences.subscribe(snapshot => {
      for (const [id, button] of themeButtons) button.setAttribute('aria-pressed', String(id === snapshot.values.theme));
      sounds.checked = snapshot.values.soundsEnabled;
      volume.value = String(snapshot.values.soundVolume);
      volumeValue.textContent = snapshot.values.soundVolume + '%';
      saveState.textContent = snapshot.saveState === 'saving' ? 'Salvando…' : snapshot.saveState === 'saved' ? 'Salvo' : snapshot.saveState === 'error' ? 'Não foi possível salvar' : '';
    });
    let wasAuthenticated = false;
    const unsubscribeAccount = account.subscribe(snapshot => {
      const authenticated = snapshot.status === 'authenticated' && snapshot.userId;
      guestLogin.hidden=Boolean(authenticated);
      loginLink.hidden=Boolean(authenticated);
      const success=doc.getElementById('login-success');if(loginPage&&success)success.hidden=!authenticated;
      const recovery=doc.getElementById('login-recovery');if(loginPage&&recovery)recovery.hidden=!(authenticated&&new URLSearchParams(root.location.search).get('account')==='recovery');
      guest.hidden = Boolean(authenticated);
      profile.hidden = !authenticated;
      reset.element.hidden = !authenticated;
      if (!authenticated && wasAuthenticated) {
        loginMode(false);
        signIn.element.reset(); signUp.element.reset(); recover.element.reset(); message('');
      }
      wasAuthenticated = Boolean(authenticated);
      if (!authenticated) {
        renderPhoto(null);
        status.textContent = snapshot.status === 'unconfigured' ? 'Contas ainda não configuradas neste site. Você continua como convidado.'
          : snapshot.status === 'confirmation-required' ? 'Confirme seu e-mail para ativar a conta.'
          : snapshot.status === 'reauth-required' ? 'Sessão expirada. Entre novamente para salvar no servidor.'
          : snapshot.status === 'error' ? 'Contas indisponíveis agora. Você continua como convidado.'
          : snapshot.status === 'loading' ? 'Verificando sua sessão…'
          : 'Convidado — preferências salvas neste dispositivo.';
        trigger.textContent = '⚙ Configurações';
        renderedUserId = null;
        return;
      }
      status.textContent = 'Conta @' + snapshot.profile.username;
      renderPhoto(snapshot.profile);
      trigger.textContent = '⚙ ' + (snapshot.profile.displayName || 'Configurações');
      if (renderedUserId !== snapshot.userId) {
        renderedUserId = snapshot.userId;
        profileDisplay.input.value = snapshot.profile.displayName;
        profileUsername.input.value = snapshot.profile.username;
        selectAvatar(snapshot.profile.avatar);
      }
      note.hidden = true;
    });

    return {
      destroy() {
        doc.removeEventListener('keydown', onKeydown);
        unsubscribePreferences();
        unsubscribeAccount();
        friendsUI?.destroy();
        socialUI?.destroy();backgroundStore?.dispose();unsubscribeBackground?.();
        root.removeEventListener?.('campos-social-inbox',onInbox);
        panel.remove();
        friendsPanel.remove();navigation.remove();
        trigger.remove();
      }
    };
  }

  return {mount,AVATARS};
});
