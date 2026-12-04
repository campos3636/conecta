const $ = id => document.getElementById(id);
const MAX = 10;
let peer, localStream, displayStream, hostConnection, isHost = false, roomCode = '', userName = '', hasCamera = true;
let starting = false, releaseSession = null;
let screenStarting = false, screenAttempt = 0, placeholderTimer = null, cameraOn = false;
let audioContext;
const audioNodes = new Map();
const voiceMonitors = new Map();
// Storage can be blocked by privacy settings or full. A guest must still join:
// fall back to memory for this page instead of aborting the whole application.
const safeStorage = (() => {
  const memory = new Map();
  let store = null;
  try {
    store = window.localStorage;
    store.setItem('__campos_probe__','1'); store.removeItem('__campos_probe__');
  } catch { store = null; }
  return {
    getItem(key) { try { return store ? store.getItem(key) : (memory.get(key) ?? null); } catch { return memory.get(key) ?? null; } },
    setItem(key, value) { if (store) { try { store.setItem(key, value); return; } catch { /* fall back to memory and report that it was not persisted */ } } memory.set(key, String(value)); throw new Error('STORAGE_UNAVAILABLE'); },
    removeItem(key) { try { if (store) store.removeItem(key); } catch {} memory.delete(key); }
  };
})();
const browserId = safeStorage.getItem('conecta-browser-id') || crypto.randomUUID();
try { safeStorage.setItem('conecta-browser-id', browserId); } catch {}
const connections = new Map(), calls = new Map(), members = new Map();
const memberIds = new Map();
const mediaLinks = new Map();
const pendingMediaCalls = new Map();
const screenSendHealth = new Map(), screenReceiveHealth = new Map();
let screenPlaceholder, silentTrack, silentSource, silentContext;
let screenSession = null;
let captureRequest = null;
const SCREEN_CONNECT_TIMEOUT = 12000, SCREEN_MAX_RETRIES = 2;
const profiles = new Map();
const verifiedProfiles = new Map(), identityAttempts = new Map();
const connectionMonitors = new Map();
let callIdentity = null, localIdentityReference = null;
let socialCalls=null,socialHostSecret=null;
let socialJoinTicket=new URLSearchParams(location.search).get('social');
if(socialJoinTicket){const clean=new URL(location.href);clean.searchParams.delete('social');history.replaceState(null,'',clean.href);}
const AVATARS = [
  {id:'gamepad', icon:'🎮', name:'Controle'}, {id:'headset', icon:'🎧', name:'Fone'},
  {id:'fox', icon:'🦊', name:'Raposa'}, {id:'cat', icon:'🐱', name:'Gato'},
  {id:'robot', icon:'🤖', name:'Robô'}, {id:'rocket', icon:'🚀', name:'Foguete'},
  {id:'ghost', icon:'👻', name:'Fantasma'}, {id:'panda', icon:'🐼', name:'Panda'}
];
let selectedAvatar = 'gamepad';
try { selectedAvatar = normalizeProfile({avatar:safeStorage.getItem('campos-avatar')}).avatar; } catch {}

function normalizeProfile(profile) {
  return {avatar:AVATARS.some(item => item.id === profile?.avatar) ? profile.avatar : 'gamepad', cameraOn:profile?.cameraOn === true, micOn:profile?.micOn !== false, reference:typeof profile?.reference === 'string' && /^[0-9a-f-]{36}$/i.test(profile.reference) ? profile.reference : null};
}
function localProfile() {
  return {avatar:selectedAvatar, cameraOn, micOn:localStream?.getAudioTracks()[0]?.enabled !== false, reference:localIdentityReference};
}
function refreshParticipant(id) {
  const tile = document.getElementById('video-' + id);
  if (!tile || id.startsWith('screen-')) return;
  const profile = profiles.get(id) || normalizeProfile();
  const avatar = AVATARS.find(item => item.id === profile.avatar);
  tile.querySelector('.avatar-icon').textContent = avatar.icon;
  tile.querySelector('.avatar-name').textContent = members.get(id) || 'Participante';
  tile.querySelector('.avatar-state').textContent = profile.cameraOn ? 'Conectando câmera…' : 'Câmera desligada';
  const verified = (peer?.id === id || mediaLinks.has(id)) ? verifiedProfiles.get(id) : null;
  const identityLabel = tile.querySelector('.identity-status');
  if (identityLabel) identityLabel.textContent = verified ? '@' + verified.username + ' · Conta verificada' : identityAttempts.has(id) ? 'Validando conta…' : 'Convidado';
  const photo = tile.querySelector('.profile-photo');
  const photoURL = verified ? window.CamposProfileImage?.avatarURL(window.CAMPOS_ACCOUNTS_CONFIG, verified.avatarPath) : null;
  if (photo) {
    if (photoURL) { if (photo.getAttribute('src') !== photoURL) { photo.hidden = false; photo.src = photoURL; } }
    else { photo.hidden = true; photo.removeAttribute('src'); }
    tile.querySelector('.avatar-icon').hidden = !photo.hidden;
  }
  if (verified) tile.querySelector('.avatar-name').textContent = verified.displayName;
  tile.querySelector('.tile-name').textContent = (members.get(id) || 'Participante') + (peer?.id === id ? ' (você)' : '') + (profile.micOn ? '' : ' · 🔇');
  const video = tile.querySelector('video');
  const showVideo = profile.cameraOn && video.readyState >= 2 && video.videoWidth > 0;
  tile.classList.toggle('camera-visible', showVideo);
  renderConnectionQuality();
}
function setProfile(id, profile) {
  const normalized = normalizeProfile(profile);
  profiles.set(id, normalized); refreshParticipant(id);
  if (!normalized.reference || !callIdentity) { verifiedProfiles.delete(id); identityAttempts.delete(id); refreshParticipant(id); return; }
  resolveParticipantIdentity(id, normalized.reference);
}
function resolveParticipantIdentity(id, reference) {
  const attempt = {}; identityAttempts.set(id,attempt); refreshParticipant(id);
  const activePeer = peer;
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null),3000); });
  Promise.race([callIdentity.resolve(reference,id),timeout]).then(profile => {
    if (peer !== activePeer || !members.has(id) || identityAttempts.get(id) !== attempt) return;
    identityAttempts.delete(id);
    if (profile) { verifiedProfiles.set(id,profile); if(isHost&&id!==peer.id)void admitSocialMember(id,reference,activePeer); }
    else { verifiedProfiles.delete(id); notice('Conta não verificada agora. A chamada continua como convidado.'); }
    refreshParticipant(id);
  }).finally(() => clearTimeout(timer));
}
async function registerLocalIdentity() {
  const activePeer = peer;
  if (!activePeer?.id || !callIdentity) return;
  const reference = await callIdentity.begin(activePeer.id);
  if (peer !== activePeer) return;
  localIdentityReference = reference; publishProfile();
  if(reference&&selfAdmitted)void syncSocialRoom();
}
async function admitSocialMember(id,reference,activePeer=peer){
  try{const admitted=await socialCalls?.admit(reference);if(admitted&&peer===activePeer&&profiles.get(id)?.reference===reference)connections.get(id)?.send({type:'social-admitted'});}catch{}
}
async function syncSocialRoom(){
  const activePeer=peer,reference=localIdentityReference;
  if(!activePeer||(!reference&&!isHost)||!selfAdmitted)return;
  const ready=await socialCalls?.begin({reference,roomCode,hosting:isHost,hostSecret:socialHostSecret});
  if(ready&&peer===activePeer&&isHost)for(const id of verifiedProfiles.keys())if(id!==peer.id)void admitSocialMember(id,profiles.get(id)?.reference,activePeer);
}
function publishProfile() {
  if (!peer) return;
  setProfile(peer.id, localProfile());
  if (isHost) broadcast({type:'profile', id:peer.id, profile:localProfile()});
  else if (hostConnection?.open) hostConnection.send({type:'profile', profile:localProfile()});
}
function createPlaceholder() {
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
  const ctx = canvas.getContext('2d');
  const draw = () => {
    ctx.fillStyle = '#1c302b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#eef3f0';
    ctx.font = '56px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(AVATARS.find(item => item.id === selectedAvatar).icon, 160, 90);
  };
  draw();
  const track = canvas.captureStream(1).getVideoTracks()[0];
  // Redraw after capture starts: a one-time canvas drawing can arrive black remotely.
  clearInterval(placeholderTimer); placeholderTimer = setInterval(draw, 1000);
  return track;
}
function microphoneConstraints(deviceId) {
  return {echoCancellation:true, noiseSuppression:true, autoGainControl:true, ...(deviceId ? {deviceId:{exact:deviceId}} : {})};
}

function notice(message, action) {
  const box = $('notice'); box.replaceChildren();
  if (!message) return;
  const text = document.createElement('span'); text.textContent = message;
  const close = document.createElement('button'); close.textContent = '✕'; close.className = 'notice-close'; close.setAttribute('aria-label', 'Fechar aviso'); close.onclick = () => box.replaceChildren();
  box.append(text);
  if (action) { const button = document.createElement('button'); button.className = 'notice-action'; button.textContent = action.label; button.onclick = action.run; box.append(button); }
  box.append(close);
}
function highlightTile(tile) {
  const selected = tile.classList.contains('featured');
  document.querySelectorAll('#videos .featured').forEach(item => { item.classList.remove('featured'); const button = item.querySelector('.feature-button'); if (button) { button.textContent = '☆ Destacar'; button.setAttribute('aria-pressed', 'false'); } });
  if (!selected) { tile.classList.add('featured'); const button = tile.querySelector('.feature-button'); button.textContent = '★ Em destaque'; button.setAttribute('aria-pressed', 'true'); }
}
function clearAudio(id) { const node = audioNodes.get(id); if (node) { node.source.disconnect(); node.gain.disconnect(); node.analyser?.disconnect(); audioNodes.delete(id); } }
function ensureAudioContext() {
  if (!audioContext || audioContext.state === 'closed') {
    audioContext = new AudioContext();
    audioContext.addEventListener('statechange', renderScreenDiagnostics);
  }
  return audioContext;
}
function clearVoice(id) { const monitor = voiceMonitors.get(id); if (monitor) { clearInterval(monitor.timer); monitor.source.disconnect(); monitor.analyser.disconnect(); voiceMonitors.delete(id); } }
function monitorVoice(id, stream, tile) {
  clearVoice(id);
  if (id.startsWith('screen-') || !stream.getAudioTracks().length) return;
  try {
    ensureAudioContext().resume();
    const source = audioContext.createMediaStreamSource(stream), analyser = audioContext.createAnalyser(); analyser.fftSize = 512; source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => { if (!tile.isConnected) { clearVoice(id); return; } analyser.getByteTimeDomainData(samples); let total = 0; for (const sample of samples) total += ((sample - 128) / 128) ** 2; tile.classList.toggle('speaking', Math.sqrt(total / samples.length) > 0.045); }, 200);
    voiceMonitors.set(id, {source, analyser, timer});
  } catch { /* A chamada continua funcionando mesmo sem indicador visual. */ }
}
function showScreenAudio(id, stream) {
  const key = 'screen-' + id;
  videoTile(key, 'Tela de ' + (members.get(id) || 'Participante'), stream);
}
// Prefer a broadly supported codec on recovery without removing other codecs.
function preferScreenVP8(sdp) {
  const lines = sdp.split('\r\n');
  for (let start = 0; start < lines.length; start++) {
    if (!lines[start].startsWith('m=video ')) continue;
    let end = start + 1; while (end < lines.length && !lines[end].startsWith('m=')) end++;
    const section = lines.slice(start, end), header = lines[start].split(' '), offered = header.slice(3);
    const vp8 = section.map(line => /^a=rtpmap:(\d+) VP8\/90000/i.exec(line)?.[1]).filter(id => offered.includes(id));
    const rtx = section.map(line => /^a=fmtp:(\d+) .*\bapt=(\d+)(?:;|$)/.exec(line)).filter(match => match && vp8.includes(match[2]) && offered.includes(match[1])).map(match => match[1]);
    const preferred = [...vp8, ...rtx];
    if (vp8.length) lines[start] = [...header.slice(0,3), ...preferred, ...offered.filter(id => !preferred.includes(id))].join(' ');
    start = end - 1;
  }
  return lines.join('\r\n');
}
function initializeReservedTracks() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
  canvas.getContext('2d').fillRect(0,0,16,16);
  screenPlaceholder = canvas.captureStream(0).getVideoTracks()[0]; screenPlaceholder.enabled = false;
  silentContext = new AudioContext(); silentContext.resume();
  silentSource = silentContext.createConstantSource(); silentSource.offset.value = 0;
  const destination = silentContext.createMediaStreamDestination();
  silentSource.connect(destination); silentSource.start();
  silentTrack = destination.stream.getAudioTracks()[0]; silentTrack.enabled = false;
}
function outgoingPack() {
  return CamposMediaLink.pack({microphone:localStream.getAudioTracks()[0],camera:localStream.getVideoTracks()[0],screenVideo:screenPlaceholder,screenAudio:silentTrack});
}
function clearScreenHealth(map, id) {
  const health = map.get(id); if (!health) return;
  clearInterval(health.timer); map.delete(id);
}
function screenProgress(stats, baseline) {
  const sameCounters = stats.counterKey && stats.counterKey === baseline?.counterKey;
  const reservedFrame = stats.width > 0 && stats.width <= 32 && stats.height > 0 && stats.height <= 32;
  return {connection:stats.connection,ice:stats.ice,frames:reservedFrame ? 0 : Math.max(0,stats.frames - (sameCounters ? baseline.frames : 0)),bytes:reservedFrame ? 0 : Math.max(0,stats.bytes - (sameCounters ? baseline.bytes : 0)),codec:stats.codec,limitation:stats.limitation,transport:'shared-media'};
}
function captureAudioInfo() {
  const tracks = displayStream?.getAudioTracks() || [], track = tracks.find(track => track.readyState === 'live') || tracks[0];
  const settings = track?.getSettings() || {};
  return {requested:captureRequest?.audioRequested === true,trackCount:tracks.length,status:!displayStream ? 'inactive' : !captureRequest?.audioRequested ? 'not-requested' : !track ? 'not-returned' : track.readyState === 'ended' ? 'ended' : !track.enabled ? 'disabled' : track.muted ? 'muted' : 'available',enabled:track?.enabled ?? null,muted:track?.muted ?? null,readyState:track?.readyState || null,channelCount:settings.channelCount ?? null,sampleRate:settings.sampleRate ?? null};
}
function receivedSignalLevel(id) {
  const analyser = audioNodes.get(id)?.analyser;
  if (!analyser || audioContext?.state !== 'running') return null;
  const samples = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(samples);
  let total = 0; for (const sample of samples) total += sample * sample;
  return Math.sqrt(total / samples.length);
}
function audioStatsSummary(stats, receivedId) {
  const summary = {connection:stats.connection,bytes:stats.bytes,packets:stats.packets,codec:stats.codec,audioLevel:stats.audioLevel ?? null,totalAudioEnergy:stats.totalAudioEnergy ?? null};
  if (receivedId) { const gain = audioNodes.get(receivedId)?.gain; summary.receivedSignalLevel = receivedSignalLevel(receivedId); summary.volumePercent = gain ? Math.round(gain.gain.value * 100) : null; }
  return summary;
}
function captureAudioNotice() {
  if (!displayStream) return;
  const info = captureAudioInfo();
  if (info.status === 'not-requested') { notice('Modo compatível: imagem sem áudio da tela. Seu microfone continua separado.'); return; }
  if (info.status === 'not-returned') {
    const canTryTab = captureRequest?.preferredSurface !== 'browser';
    notice('O navegador forneceu a imagem, mas não forneceu uma faixa de áudio. No Chrome/Windows, selecione Tela inteira e ative Compartilhar áudio do sistema antes de confirmar. Para som de uma aba, você pode tentar uma guia com áudio.', canTryTab ? {label:'Trocar para guia com áudio',run:() => { stopScreen(); startScreen(false, 'browser'); }} : undefined);
  } else if (info.status === 'ended' || info.status === 'disabled') notice('A faixa de áudio da transmissão foi interrompida. A imagem e o microfone são independentes; para voltar a compartilhar o som, pare a transmissão e selecione novamente a opção de áudio no navegador.');
  else if (info.status === 'muted') notice('O navegador forneceu uma faixa de áudio, mas ela está temporariamente sem dados. Confira se há som tocando na origem compartilhada.');
  else notice('O navegador forneceu uma faixa de áudio para a transmissão.');
}
function remoteScreenState(id, link, state, stream) {
  if (mediaLinks.get(id) !== link) return;
  if (state.phase === 'off') {
    clearScreenHealth(screenReceiveHealth, id); clearAudio('screen-' + id); document.getElementById('video-screen-' + id)?.remove(); renderScreenDiagnostics(); return;
  }
  let health = screenReceiveHealth.get(id);
  if (!health || health.session !== state.session || health.transfer !== state.transfer) {
    const retries = health?.session === state.session ? health.retries : 0;
    clearScreenHealth(screenReceiveHealth, id);
    health = {link,session:state.session,transfer:state.transfer,baseline:state.baseline,compatible:state.compatible,retries,startedAt:Date.now(),status:'Ativando a tela na conexão da chamada…'};
    screenReceiveHealth.set(id, health); monitorScreenReceive(id, health);
  }
  if (health.phase !== 'live' && state.phase === 'live') health.startedAt = Date.now();
  health.phase = state.phase; health.hasAudio = state.hasAudio === true;
  if (stream.getVideoTracks().length) { showScreenAudio(id, stream); if (!health.received) screenReceiveStatus(id, health, health.status); }
  renderScreenDiagnostics();
}
function localScreenState(id, link, state) {
  if (mediaLinks.get(id) !== link || !displayStream || state.session !== screenSession) return;
  let health = screenSendHealth.get(id);
  if (!health || health.transfer !== state.transfer) {
    clearScreenHealth(screenSendHealth, id);
    health = {link,session:state.session,transfer:state.transfer,baseline:state.baseline,compatible:state.compatible,attempt:state.attempt || 0,startedAt:Date.now(),status:'Ativando a tela na conexão da chamada'};
    screenSendHealth.set(id, health); monitorScreenSend(id, health);
  }
  health.phase = state.phase; health.hasAudio = displayStream.getAudioTracks().some(track => track.readyState === 'live' && track.enabled); health.limitsApplied = state.limitsApplied === true;
  if (state.phase === 'error') health.status = 'A chamada não confirmou a ativação da tela';
  renderScreenDiagnostics();
}
function renderScreenDiagnostics() {
  const panel = $('screen-diagnostics'); if (!panel) return;
  panel.hidden = !displayStream && !screenReceiveHealth.size;
  const list = $('screen-diagnostics-list'); list.replaceChildren();
  if (displayStream) {
    const info = captureAudioInfo(), row = document.createElement('p');
    const labels = {'not-requested':'não solicitado (modo compatível)','not-returned':'o navegador não forneceu uma faixa de áudio',available:'faixa de áudio capturada',muted:'faixa capturada, temporariamente sem dados',ended:'faixa de áudio encerrada',disabled:'faixa de áudio desativada'};
    row.textContent = 'Áudio na origem: ' + (labels[info.status] || info.status); list.append(row);
  }
  for (const [direction, map] of [['Envio para',screenSendHealth], ['Recepção de',screenReceiveHealth]]) {
    for (const [id, health] of map) {
      const row = document.createElement('p');
      row.textContent = direction + ' ' + (members.get(id) || 'Participante') + ': ' + health.status + (health.compatible ? ' · modo compatível' : '') + (health.hasAudio ? ' · faixa de áudio presente' : ' · sem áudio da tela');
      list.append(row);
    }
  }
  if (!list.children.length) { const row = document.createElement('p'); row.textContent = 'Aguardando outro participante para confirmar o recebimento.'; list.append(row); }
  const resume = $('audio-playback-resume'); if (resume) resume.hidden = audioContext?.state !== 'suspended';
}
function screenReceiveStatus(id, health, message) {
  health.status = message;
  const tile = document.getElementById('video-screen-' + id);
  if (tile && !health.received) { tile.classList.add('video-pending'); tile.querySelector('.screen-pending').textContent = message; }
  else if (tile) tile.classList.remove('video-pending');
  renderScreenDiagnostics();
}
function requestScreenRetry(id, manual = false) {
  const health = screenReceiveHealth.get(id);
  if (!health || health.retryRequested) return;
  if (!manual && health.retries >= SCREEN_MAX_RETRIES) {
    screenReceiveStatus(id, health, 'Não chegou imagem após as tentativas de conexão. Abra Status da transmissão para ver o diagnóstico.'); return;
  }
  if (health.link.retryScreen()) {
    health.retryRequested = true; health.retries++; health.startedAt = Date.now();
    screenReceiveStatus(id, health, manual ? 'Reconectando transmissão…' : 'Reconectando transmissão (' + health.retries + '/' + SCREEN_MAX_RETRIES + ')…');
  } else screenReceiveStatus(id, health, 'A conexão com a sala está indisponível.');
}
function monitorScreenSend(id, health) {
  health.timer = setInterval(async () => {
    if (screenSendHealth.get(id) !== health || health.checking) return;
    health.checking = true;
    try {
      const [videoStats,audioStats] = await Promise.all([health.link.stats('screenVideo', 'outbound'),health.hasAudio ? health.link.stats('screenAudio', 'outbound') : null]);
      const stats = screenProgress(videoStats, health.baseline);
      if (screenSendHealth.get(id) !== health) return;
      health.stats = stats; health.audioStats = audioStats ? audioStatsSummary(audioStats) : null;
      if (!health.confirmed && health.phase !== 'error') health.status = stats.connection === 'failed' ? 'A conexão da chamada falhou' : health.phase === 'prepare' ? 'Ativando a tela na conexão da chamada' : Date.now() - health.startedAt > SCREEN_CONNECT_TIMEOUT ? (stats.frames ? 'Enviando vídeo, mas sem confirmação de reprodução' : 'Nenhum quadro de vídeo enviado') : 'Aguardando confirmação de vídeo';
      renderScreenDiagnostics();
    } catch (err) { console.warn('Diagnóstico de envio indisponível:', err.name); }
    finally { health.checking = false; }
  }, 1000);
}
function monitorScreenReceive(id, health) {
  health.timer = setInterval(async () => {
    if (screenReceiveHealth.get(id) !== health || health.checking) return;
    health.checking = true;
    try {
      const [videoStats,audioStats] = await Promise.all([health.link.stats('screenVideo', 'inbound'),health.hasAudio ? health.link.stats('screenAudio', 'inbound') : null]);
      const stats = screenProgress(videoStats, health.baseline);
      if (screenReceiveHealth.get(id) !== health) return;
      health.stats = stats; health.audioStats = audioStats ? audioStatsSummary(audioStats, 'screen-' + id) : null;
      const video = document.getElementById('video-screen-' + id)?.querySelector('video');
      if (!health.received && health.phase === 'live' && stats.frames > 0 && video?.readyState >= 2 && video.videoWidth > 32 && video.videoHeight > 32 && !video.paused) {
        health.received = true;
        screenReceiveStatus(id, health, 'Vídeo recebido');
        health.link.confirmScreen(health.session, health.transfer);
      }
      if (!health.received && Date.now() - health.startedAt > SCREEN_CONNECT_TIMEOUT) {
        if (health.retryRequested) { health.retryRequested = false; screenReceiveStatus(id, health, 'Não foi possível renegociar a transmissão. Tente Reconectar ou copie o diagnóstico.'); }
        else requestScreenRetry(id);
      }
    } catch (err) { console.warn('Diagnóstico de recepção indisponível:', err.name); }
    finally { health.checking = false; }
  }, 1000);
}
function videoTile(id, name, stream, local = false) {
  let tile = document.getElementById('video-' + id);
  const screen = id.startsWith('screen-');
  if (!tile) {
    tile = document.createElement('div'); tile.id = 'video-' + id; tile.className = 'tile' + (screen ? ' screen-tile' : ' participant-tile');
    const video = document.createElement('video'); video.autoplay = true; video.playsInline = true; video.muted = true;
    const videoReady = () => { refreshParticipant(id); if (video.readyState >= 2 && video.videoWidth > 0 && (!screen || local || screenReceiveHealth.get(id.slice(7))?.received)) tile.classList.remove('video-pending'); };
    video.addEventListener('loadeddata', videoReady); video.addEventListener('playing', videoReady); video.addEventListener('resize', videoReady);
    const label = document.createElement('span'); label.className = 'tile-name';
    const toolbar = document.createElement('div'); toolbar.className = 'tile-toolbar';
    const footer = document.createElement('div'); footer.className = 'tile-footer';
    const fullscreen = document.createElement('button'); fullscreen.className = 'fullscreen'; fullscreen.textContent = '⛶ Tela cheia';
    const feature = document.createElement('button'); feature.className = 'feature-button'; feature.textContent = '☆ Destacar'; feature.setAttribute('aria-pressed', 'false'); feature.onclick = () => highlightTile(tile);
    video.onclick = () => highlightTile(tile);
    fullscreen.onclick = async () => {
      if (tile.classList.contains('expanded')) { tile.classList.remove('expanded'); fullscreen.textContent = '⛶ Tela cheia'; return; }
      try { if (video.webkitEnterFullscreen && !video.requestFullscreen) { video.webkitEnterFullscreen(); return; } if (video.requestFullscreen) { await video.requestFullscreen(); return; } } catch {}
      tile.classList.add('expanded'); fullscreen.textContent = '✕ Fechar';
    };
    toolbar.append(feature, fullscreen); footer.append(label); tile.append(video, toolbar, footer);
    if (!screen) {
      const avatar = document.createElement('div'); avatar.className = 'avatar-placeholder'; avatar.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('div'); icon.className = 'avatar-icon';
      const avatarName = document.createElement('strong'); avatarName.className = 'avatar-name';
      const state = document.createElement('small'); state.className = 'avatar-state';
      const identityLabel = document.createElement('small'); identityLabel.className = 'identity-status'; identityLabel.textContent = 'Convidado';
      const photo = document.createElement('img'); photo.className = 'profile-photo'; photo.alt = ''; photo.width = 96; photo.height = 96; photo.hidden = true;
      photo.style.borderRadius = '50%'; photo.style.objectFit = 'cover';
      photo.onerror = () => { photo.hidden = true; icon.hidden = false; };
      avatar.append(photo, icon, avatarName, state, identityLabel); avatar.onclick = () => highlightTile(tile); tile.append(avatar);
    } else {
      const pending = document.createElement('div'); pending.className = 'screen-pending'; pending.textContent = 'Conectando transmissão…'; tile.append(pending); tile.classList.add('video-pending');
      if (!local) {
        const retry = document.createElement('button'); retry.className = 'screen-retry'; retry.textContent = '↻'; retry.title = 'Reconectar transmissão'; retry.setAttribute('aria-label', 'Reconectar transmissão'); retry.onclick = () => requestScreenRetry(id.slice('screen-'.length), true); toolbar.insertBefore(retry, fullscreen);
      }
    }
    const play = document.createElement('button'); play.className = 'play-video'; play.textContent = '▶ Reproduzir vídeo'; play.hidden = true;
    play.onclick = () => { video.play().then(() => { play.hidden = true; }).catch(() => notice('O navegador não conseguiu reproduzir esse vídeo.')); audioContext?.resume(); };
    tile.append(play);
    if (!local) {
      const controls = document.createElement('div'); controls.className = 'volume-control';
      const volume = document.createElement('input'); volume.type = 'range'; volume.min = '0'; volume.max = '200'; volume.value = '100'; volume.setAttribute('aria-label', 'Volume de ' + name);
      const value = document.createElement('output'); value.textContent = '100%';
      volume.oninput = () => { value.textContent = volume.value + '%'; const node = audioNodes.get(id); if (node) node.gain.gain.value = Number(volume.value) / 100; audioContext?.resume(); };
      controls.append(volume, value); footer.append(controls);
    }
    $('videos').append(tile);
  }
  tile.querySelector('.tile-name').textContent = name + (local ? ' (você)' : '');
  const video = tile.querySelector('video');
  if (video.srcObject !== stream) video.srcObject = stream;
  video.play().catch(err => { if (tile.isConnected && err.name !== 'AbortError') tile.querySelector('.play-video').hidden = false; });
  refreshParticipant(id);
  monitorVoice(id, stream, tile);
  if (!local && stream.getAudioTracks().length) {
    clearAudio(id);
    video.muted = true;
    try {
      ensureAudioContext();
      const source = audioContext.createMediaStreamSource(stream), gain = audioContext.createGain(), analyser = audioContext.createAnalyser(); analyser.fftSize = 512;
      gain.gain.value = Number(tile.querySelector('input').value) / 100; source.connect(gain).connect(audioContext.destination); source.connect(analyser);
      audioNodes.set(id, {source, gain, analyser}); audioContext.resume();
    } catch { tile.querySelector('video').muted = false; notice('Controle de volume ampliado indisponível neste navegador.'); }
  }
}
function updateCount() { $('count').textContent = `${members.size} / ${MAX}`; }
function clearMediaLink(id, remove = false) {
  connectionMonitors.get(id)?.dispose(); connectionMonitors.delete(id);
  const qualityLabel=document.getElementById('video-'+id)?.querySelector('.connection-quality');
  if(qualityLabel){qualityLabel.textContent='Desconectado';qualityLabel.dataset.quality='disconnected';}
  const link = mediaLinks.get(id); mediaLinks.delete(id); link?.dispose();
  clearAudio(id); clearAudio('screen-' + id); clearVoice(id);
  for (const map of [screenSendHealth,screenReceiveHealth]) {
    const health = map.get(id); if (!health) continue;
    clearInterval(health.timer);
    if (remove) map.delete(id);
    else { health.status = 'A conexão da chamada foi encerrada'; health.confirmed = false; health.received = false; health.stats = {connection:'closed',frames:0,bytes:0,transport:'shared-media'}; }
  }
  if (remove) { document.getElementById('video-' + id)?.remove(); document.getElementById('video-screen-' + id)?.remove(); }
  else {
    const tile = document.getElementById('video-screen-' + id);
    if (tile) { tile.classList.add('video-pending'); tile.querySelector('.screen-pending').textContent = 'A conexão da chamada foi encerrada. Saia e entre novamente.'; }
  }
  renderScreenDiagnostics();
  renderConnectionQuality();
}
function setupCall(call, pack, answer = false) {
  if (calls.has(call.peer)) { call.close(); return false; }
  calls.set(call.peer, call);
  const id = call.peer;
  const link = new CamposMediaLink(call, pack, {screenVideo:screenPlaceholder,screenAudio:silentTrack}, {
    onParticipant:stream => { if (mediaLinks.get(id) === link) videoTile(id, members.get(id) || 'Participante', stream); },
    onRemoteScreen:(state, stream) => remoteScreenState(id, link, state, stream),
    onLocalScreen:state => localScreenState(id, link, state),
    onConfirmed:packet => { const health = screenSendHealth.get(id); if (health?.session === packet.session && health.transfer === packet.transfer) { health.confirmed = true; health.status = 'Vídeo recebido'; renderScreenDiagnostics(); } },
    onWarning:err => console.warn('Limite de envio indisponível:', err.name),
    onError:err => { if (mediaLinks.get(id) !== link) return; const health = screenSendHealth.get(id); if (health) { health.phase = 'error'; health.status = 'Não foi possível atualizar a faixa de vídeo da tela'; renderScreenDiagnostics(); } console.warn('Falha na mídia compartilhada:', err.name); notice('Não foi possível atualizar a tela para ' + (members.get(id) || 'um participante') + '. A captura continua ativa para os demais.'); }
  });
  mediaLinks.set(id, link);
  if (window.CamposConnectionQuality) {
    const monitor=window.CamposConnectionQuality.createMonitor({link,onUpdate:()=>{if(mediaLinks.get(id)===link)renderConnectionQuality();}});
    connectionMonitors.set(id,monitor);monitor.start();
  }
  call.on('close', () => { if (calls.get(id) !== call) return; calls.delete(id); clearMediaLink(id, !peer || !members.has(id)); });
  call.on('error', () => { if (calls.get(call.peer) === call && peer) notice('Não foi possível conectar a mídia de um participante.'); });
  try {
    if (answer) call.answer(pack.stream, {sdpTransform:preferScreenVP8});
    link.bind();
    if (displayStream) link.setScreen(displayStream, screenSession).catch(err => link.callbacks.onError(err));
  } catch (err) { clearMediaLink(id, true); calls.delete(id); call.close(); notice('Não foi possível preparar as faixas de mídia da chamada.'); return false; }
  return true;
}
function acceptPendingMedia(id) {
  const pending = pendingMediaCalls.get(id);
  if (!pending || !members.has(id) || !peer || !localStream) return;
  clearTimeout(pending.timer); pendingMediaCalls.delete(id);
  setupCall(pending.call, outgoingPack(), true);
}
function incomingMediaCall(call) {
  if (call.metadata?.mediaProtocol !== CamposMediaLink.protocol) { call.close(); notice('Um participante está com a versão antiga. Todos precisam atualizar e entrar em uma sala nova.'); return; }
  if (members.has(call.peer)) { setupCall(call, outgoingPack(), true); return; }
  // Signaling can beat the host's membership message. Wait briefly, but never
  // send microphone/camera/screen to a peer not admitted to this room.
  if (pendingMediaCalls.size >= MAX || pendingMediaCalls.has(call.peer)) { call.close(); return; }
  const timer = setTimeout(() => { if (pendingMediaCalls.get(call.peer)?.call === call) { pendingMediaCalls.delete(call.peer); call.close(); } }, 4000);
  pendingMediaCalls.set(call.peer, {call,timer});
}
function broadcast(message) { for (const conn of connections.values()) if (conn.open) conn.send(message); }
function validChat(data) {
  return data && ((data.kind === 'text' && typeof data.content === 'string' && data.content.trim().length > 0 && data.content.length <= 1000) || (data.kind === 'image' && typeof data.content === 'string' && data.content.length <= 700000 && /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data.content)));
}
function renderChat(data, own = false) {
  if (!validChat(data)) return;
  const list = $('chat-messages'), bubble = document.createElement('article'); bubble.className = 'chat-bubble' + (own ? ' own' : '');
  const author = document.createElement('strong'); author.textContent = own ? 'Você' : String(data.name || 'Participante').slice(0, 30); bubble.append(author);
  if (data.kind === 'text') { const text = document.createElement('p'); text.textContent = data.content; bubble.append(text); }
  else { const image = document.createElement('img'); image.src = data.content; image.alt = 'Imagem enviada por ' + author.textContent; image.loading = 'lazy'; bubble.append(image); }
  list.append(bubble); list.scrollTop = list.scrollHeight;
  if (!own && $('chat-panel').hidden) { $('chat-toggle').textContent = '💬 Chat • nova mensagem'; }
}
function sendChat(kind, content) {
  const message = {type:'chat', kind, content, name:userName};
  if (!validChat(message)) return false;
  if (!peer || $('meeting').hidden) { notice('Entre em uma chamada antes de enviar mensagens.'); return false; }
  if (!isHost && !hostConnection?.open) { notice('Não foi possível enviar: conexão com a sala indisponível.'); return false; }
  if (isHost) broadcast(message); else hostConnection.send(message);
  renderChat(message, true); return true;
}
function removeMember(id) {
  if(isHost)void socialCalls?.remove(profiles.get(id)?.reference).catch(()=>{});
  membershipNotifier?.memberLeft(id);
  verifiedProfiles.delete(id); identityAttempts.delete(id);
  const pending = pendingMediaCalls.get(id); if (pending) { clearTimeout(pending.timer); pendingMediaCalls.delete(id); pending.call.close(); }
  members.delete(id); memberIds.delete(id); profiles.delete(id); connections.delete(id); calls.get(id)?.close(); calls.delete(id);
  clearMediaLink(id, true); updateCount();
}
function handleHostConnection(conn) {
  const acceptingPeer=peer;
  let admitted = false,checkingTicket=false;
  conn.on('data', async data => {
    if (!peer || peer!==acceptingPeer || !isHost) return;
    if (admitted) {
      if (data?.type === 'profile') { setProfile(conn.peer, data.profile); broadcast({type:'profile', id:conn.peer, profile:profiles.get(conn.peer)}); }
      if (data?.type === 'chat' && validChat(data)) {
        const message = {type:'chat', kind:data.kind, content:data.content, name:members.get(conn.peer)};
        renderChat(message); for (const other of connections.values()) if (other !== conn && other.open) other.send(message);
      }
      return;
    }
    if (data?.type !== 'join') return;
    if(checkingTicket)return;
    if (data.mediaProtocol !== CamposMediaLink.protocol) { conn.send({type:'upgrade-required'}); setTimeout(() => conn.close(), 500); return; }
    if(data.socialTicket){
      checkingTicket=true;let valid=false;
      try{valid=await account.rpc('social_consume_ticket',{ticket:data.socialTicket,reference:data.profile?.reference,peer_id:conn.peer,room_code:roomCode,host_secret:socialHostSecret},{expectedUserId:account.getSnapshot().userId});}catch{}
      checkingTicket=false;if(peer!==acceptingPeer||!isHost||conn.open===false)return;
      if(!valid){conn.send({type:'invitation-invalid'});setTimeout(()=>conn.close(),500);return;}
    }
    if (typeof data.browserId !== 'string' || !data.browserId || Array.from(memberIds.values()).includes(data.browserId)) { conn.send({type:'duplicate'}); setTimeout(() => conn.close(), 500); return; }
    if (members.size >= MAX) { conn.send({type:'full'}); setTimeout(() => conn.close(), 500); return; }
    admitted = true; connections.set(conn.peer, conn); members.set(conn.peer, String(data.name || 'Participante').slice(0,30)); memberIds.set(conn.peer, data.browserId);
    setProfile(conn.peer, data.profile);
    membershipNotifier?.memberJoined(conn.peer);
    acceptPendingMedia(conn.peer);
    conn.send({type:'welcome', members: Array.from(members.entries()), profiles:Array.from(profiles.entries()),mediaProtocol:CamposMediaLink.protocol});
    broadcast({type:'member', id:conn.peer, name:members.get(conn.peer), profile:profiles.get(conn.peer)}); updateCount();
  });
  conn.on('close', () => { if (admitted && connections.get(conn.peer) === conn) { removeMember(conn.peer); broadcast({type:'left', id:conn.peer}); } });
  conn.on('error', () => { if (admitted && connections.get(conn.peer) === conn) { removeMember(conn.peer); broadcast({type:'left', id:conn.peer}); } });
}
function setupClient(conn) {
  hostConnection = conn;
  conn.on('open', () => conn.send({type:'join', name:userName, browserId, profile:localProfile(),socialTicket:socialJoinTicket||null,mediaProtocol:CamposMediaLink.protocol}));
  conn.on('data', data => {
    if (hostConnection !== conn || !peer) return;
    if(data?.type==='social-admitted')void syncSocialRoom();
    if(data?.type==='invitation-invalid'){alert('O convite expirou ou não pertence à sua conta. Peça outro convite ao seu amigo.');leave();}
    if (data?.type === 'full') { alert('Esta sala já atingiu o limite de 10 pessoas.'); leave(); }
    if (data?.type === 'duplicate') { alert('Este ID já está participando da sala.'); leave(); }
    if (data?.type === 'upgrade-required') { alert('Atualize a página antes de entrar. Esta sala usa uma nova versão da chamada.'); leave(); }
    if (data?.type === 'welcome' && !selfAdmitted) {
      if (data.mediaProtocol !== CamposMediaLink.protocol) { alert('O anfitrião precisa atualizar a página e criar uma sala nova para esta versão.'); leave(); return; }
      for (const [id, name] of data.members) members.set(id, name);
      if (Array.isArray(data.profiles)) for (const [id, profile] of data.profiles) setProfile(id, profile);
      updateCount(); showMeeting();
      socialJoinTicket=null;
      for (const [id] of members) if (id !== peer.id) { if (pendingMediaCalls.has(id)) acceptPendingMedia(id); else { const pack = outgoingPack(); const call = peer.call(id, pack.stream, {metadata:{mediaProtocol:CamposMediaLink.protocol},sdpTransform:preferScreenVP8}); if (call) setupCall(call, pack); } }
    }
    if (data?.type === 'member') { const existed=members.has(data.id); members.set(data.id, data.name); setProfile(data.id, data.profile); acceptPendingMedia(data.id); updateCount(); if(!existed)membershipNotifier?.memberJoined(data.id); }
    if (data?.type === 'profile' && members.has(data.id)) setProfile(data.id, data.profile);
    if (data?.type === 'left') removeMember(data.id);
    if (data?.type === 'chat') renderChat(data);
  });
  conn.on('close', () => { if (hostConnection === conn && peer && !peer.destroyed) { alert('A sala foi encerrada porque o anfitrião saiu ou perdeu a conexão.'); leave(); } });
  conn.on('error', () => { if (hostConnection === conn) notice('Conexão com o anfitrião interrompida.'); });
}
let selfAdmitted=false;
function showMeeting() { $('welcome').hidden = true; $('meeting').hidden = false; $('room-code').textContent = roomCode; videoTile(peer.id, userName, localStream, true); if(!selfAdmitted){selfAdmitted=true;membershipNotifier?.begin(crypto.randomUUID(),peer.id);membershipNotifier?.admitSelf([...members.keys()]);} if(localIdentityReference||isHost)void syncSocialRoom();renderConnectionQuality();window.scrollTo(0, 0); }
async function start(host) {
  void notificationPlayer?.unlock();
  if (starting || peer) return;
  userName = $('name').value.trim(); roomCode = $('room').value.trim().toLowerCase();
  if (!userName || !roomCode || !/^[a-z0-9]{1,32}$/.test(roomCode)) { alert('Informe seu nome e um código de sala válido (letras e números).'); return; }
  if (!window.Peer || !window.CamposMediaLink) { alert('Não foi possível carregar o serviço de conexão. Verifique sua internet e atualize a página.'); return; }
  if (!navigator.locks) { alert('Seu navegador não oferece o recurso necessário para impedir sessões duplicadas. Use uma versão recente do Edge ou Chrome.'); return; }
  starting = true; $('create').disabled = $('join').disabled = true;
  try {
    const acquired = await new Promise((resolve, reject) => {
      navigator.locks.request('conecta-sessao', {ifAvailable:true}, lock => {
        if (!lock) { resolve(false); return; }
        return new Promise(release => { releaseSession = release; resolve(true); });
      }).catch(reject);
    });
    if (!acquired) { alert('Você já possui uma chamada aberta em outra aba deste navegador.'); return; }
    const selectedMic = $('mic-select')?.value;
    localStream = await navigator.mediaDevices.getUserMedia({audio:microphoneConstraints(selectedMic)});
    localStream.addTrack(createPlaceholder()); hasCamera = false; cameraOn = false;
    initializeReservedTracks();
    $('camera').disabled = false; $('camera').textContent = '▣ Ligar câmera';
    // BUNDLE puts all reserved RTP tracks and the media control channel on the
    // same ICE transport. No account or new relay service is added here.
    isHost = host;socialHostSecret=host?crypto.randomUUID():null; const activePeer = new Peer(host ? 'conecta-room-' + roomCode : undefined, {config:{bundlePolicy:'max-bundle',iceServers:[{urls:'stun:stun.l.google.com:19302'}]}}); peer = activePeer;
    peer.on('open', async id => {
      if(peer!==activePeer)return;members.set(id,userName);memberIds.set(id,browserId);setProfile(id,localProfile());
      if(host){updateCount();showMeeting();}
      if(socialJoinTicket){await registerLocalIdentity();if(peer!==activePeer)return;if(!localIdentityReference){alert('Entre na sua conta antes de usar este convite.');leave();return;}}
      if(!host)setupClient(peer.connect('conecta-room-'+roomCode,{reliable:true}));
      if(!socialJoinTicket)void registerLocalIdentity();
    });
    peer.on('connection', conn => { if (peer === activePeer && isHost) handleHostConnection(conn); else conn.close(); });
    peer.on('call', call => { if (peer !== activePeer || !localStream) { call.close(); return; } incomingMediaCall(call); });
    peer.on('error', err => { if (peer !== activePeer) return; console.error(err); alert(err.type === 'peer-unavailable' ? 'Sala não encontrada ou participante indisponível.' : 'Erro de conexão: ' + err.type); if ($('meeting').hidden) leave(); else notice('Erro de conexão: ' + err.type); });
    peer.on('disconnected', () => { if (peer === activePeer) notice('Conexão com o servidor de sinalização perdida.'); });
  } catch (err) { alert('Não foi possível acessar o microfone ou a câmera. Verifique se o microfone está conectado e autorizado no navegador e no Windows.'); leave(); }
  finally { starting = false; $('create').disabled = $('join').disabled = false; }
}
async function replaceVideo(track) {
  await Promise.all(Array.from(mediaLinks.values(), link => link.replaceSlot('camera', track)));
}
function screenErrorMessage(err) {
  const messages = {
    NotAllowedError:'O compartilhamento foi cancelado ou bloqueado. Confira as permissões de gravação de tela do navegador e do sistema.',
    NotReadableError:'O navegador não conseguiu capturar a tela ou o áudio do sistema. Você pode tentar o modo compatível sem áudio.',
    OverconstrainedError:'O navegador não aceitou a qualidade solicitada. Tente o modo compatível, sem áudio e com a qualidade escolhida pelo navegador.',
    AbortError:'A captura foi interrompida pelo navegador ou pelo sistema. Você pode tentar o modo compatível.',
    InvalidStateError:'A janela precisa estar ativa. Volte a esta aba e clique em Compartilhar tela novamente.',
    NotFoundError:'Nenhuma tela está disponível para captura neste dispositivo.',
    TypeError:'Este navegador não aceitou as opções de captura. Você pode tentar o modo compatível.'
  };
  return (messages[err?.name] || 'Não foi possível capturar a tela. Verifique o navegador e as permissões do sistema.') + ' (' + (err?.name || 'Erro desconhecido') + ')';
}
function resetScreenButton() {
  $('screen').disabled = false;
  $('screen').textContent = displayStream ? '▤ Parar compartilhamento' : '▤ Compartilhar tela';
  $('screen').classList.toggle('active', !!displayStream);
}
function stopScreen() {
  screenAttempt++; screenStarting = false;
  screenSession = null;
  const old = displayStream; displayStream = null;
  captureRequest = null;
  for (const id of screenSendHealth.keys()) clearScreenHealth(screenSendHealth, id);
  for (const link of mediaLinks.values()) link.setScreen(null, null).catch(err => link.callbacks.onError(err));
  old?.getTracks().forEach(track => { track.onended = null; track.stop(); });
  document.getElementById('video-screen-local')?.remove(); resetScreenButton(); notice(''); renderScreenDiagnostics();
}
async function startScreen(compatible = false, preferredSurface = 'monitor') {
  if (screenStarting || displayStream || !peer || $('meeting').hidden) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) {
    notice('Este navegador não oferece compartilhamento de tela. No computador, abra o link em uma versão atual do Edge, Chrome ou Firefox. No celular, você ainda pode assistir às transmissões.'); return;
  }
  const activePeer = peer, attempt = ++screenAttempt;
  screenStarting = true; $('screen').disabled = true; $('screen').textContent = 'Escolha uma tela…';
  let stream;
  try {
    // Keep this call directly in the click handler: capture requires a user gesture.
    // Experimental windowAudio options are intentionally omitted for compatibility.
    stream = await navigator.mediaDevices.getDisplayMedia(compatible
      ? {video:true, audio:false}
      : {video:{width:{ideal:1920}, height:{ideal:1080}, frameRate:{ideal:60},displaySurface:preferredSurface},audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,suppressLocalAudioPlayback:false},systemAudio:'include'});
    if (peer !== activePeer || attempt !== screenAttempt || $('meeting').hidden) { stream.getTracks().forEach(track => track.stop()); return; }
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') throw new DOMException('Captura sem vídeo', 'NotReadableError');
    displayStream = stream; screenSession = crypto.randomUUID();
    captureRequest = {audioRequested:!compatible,preferredSurface:compatible ? null : preferredSurface};
    track.onended = () => { if (displayStream === stream) stopScreen(); };
    const audioChanged = () => {
      if (displayStream !== stream) return;
      captureAudioNotice();
      for (const link of mediaLinks.values()) link.refreshAudio().catch(err => link.callbacks.onError(err));
      for (const health of screenSendHealth.values()) health.hasAudio = stream.getAudioTracks().some(track => track.readyState === 'live' && track.enabled);
      renderScreenDiagnostics();
    };
    for (const audio of stream.getAudioTracks()) for (const event of ['mute','unmute','ended']) audio.addEventListener(event, audioChanged);
    videoTile('screen-local', 'Sua transmissão', stream, true);
    captureAudioNotice();
  } catch (err) {
    stream?.getTracks().forEach(track => track.stop());
    if (peer !== activePeer || attempt !== screenAttempt) return;
    displayStream = null; screenSession = null; captureRequest = null; document.getElementById('video-screen-local')?.remove();
    console.warn('Falha na captura da tela:', err.name, err.message);
    const canRetry = !compatible && ['NotReadableError','OverconstrainedError','AbortError','TypeError'].includes(err.name);
    notice(screenErrorMessage(err), canRetry ? {label:'Tentar modo compatível (sem áudio)', run:() => startScreen(true)} : undefined);
  } finally {
    if (attempt === screenAttempt) { screenStarting = false; resetScreenButton(); }
  }
  // Replace reserved tracks on the existing media connections only.
  if (displayStream === stream && stream) for (const link of mediaLinks.values()) link.setScreen(stream, screenSession).catch(err => link.callbacks.onError(err));
}
function leave({explicit=false,reason='room-ended'}={}) {
  void socialCalls?.end();
  membershipNotifier?.end({explicit,reason:selfAdmitted?reason:'cancelled'});selfAdmitted=false;
  for(const monitor of connectionMonitors.values())monitor.dispose();connectionMonitors.clear();
  void callIdentity?.end(); localIdentityReference = null; verifiedProfiles.clear(); identityAttempts.clear();
  const oldPeer = peer; peer = null; hostConnection = null; if (oldPeer) oldPeer.destroy();
  stopScreen(); clearInterval(placeholderTimer); placeholderTimer = null; cameraOn = false;
  for (const id of screenReceiveHealth.keys()) clearScreenHealth(screenReceiveHealth, id);
  localStream?.getTracks().forEach(t => t.stop()); displayStream?.getTracks().forEach(t => t.stop());
  for (const link of mediaLinks.values()) link.dispose(); mediaLinks.clear();
  for (const pending of pendingMediaCalls.values()) { clearTimeout(pending.timer); pending.call.close(); } pendingMediaCalls.clear();
  screenPlaceholder?.stop(); silentTrack?.stop(); silentSource?.stop(); silentContext?.close();
  screenPlaceholder = silentTrack = silentSource = silentContext = null;
  localStream = displayStream = null; calls.clear(); connections.clear(); members.clear(); memberIds.clear(); profiles.clear(); $('videos').replaceChildren();
  for (const id of audioNodes.keys()) clearAudio(id);
  for (const id of voiceMonitors.keys()) clearVoice(id);
  $('chat-messages').replaceChildren(); $('chat-input').value = ''; $('chat-panel').hidden = true; $('chat-toggle').textContent = '💬 Chat';
  if (releaseSession) { releaseSession(); releaseSession = null; }
  $('welcome').hidden = false; $('meeting').hidden = true; notice(''); $('screen').textContent = '▤ Compartilhar tela'; $('screen').classList.remove('active'); $('mic').textContent = '🎙 Microfone ligado'; $('camera').textContent = '▣ Câmera ligada'; $('camera').disabled = false;
  renderScreenDiagnostics();
  renderConnectionQuality();
}
$('create').onclick = () => { const url = new URL('sala.html', location.href); url.searchParams.set('sala', crypto.randomUUID().replaceAll('-', '').slice(0, 16)); url.searchParams.set('criar', '1'); location.href = url.href; };
$('join').onclick = () => { if (!location.pathname.endsWith('/sala.html')) { const code = $('room').value.trim().toLowerCase(); if (!/^[a-z0-9]{1,32}$/.test(code)) { alert('Informe um código de sala válido.'); return; } const url = new URL('sala.html', location.href); url.searchParams.set('sala', code); location.href = url.href; } else start(new URLSearchParams(location.search).has('criar')); }; $('leave').onclick = leave;
$('mic').onclick = () => { const t = localStream?.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; $('mic').textContent = t.enabled ? '🎙 Microfone ligado' : '🎙 Microfone desligado'; publishProfile(); };
$('camera').onclick = async () => {
  if (!localStream || !peer) return;
  const t = localStream.getVideoTracks()[0];
  if (hasCamera && t?.readyState === 'live') { t.enabled = !t.enabled; cameraOn = t.enabled; $('camera').textContent = t.enabled ? '▣ Câmera ligada' : '▣ Câmera desligada'; publishProfile(); return; }
  const activePeer = peer; $('camera').disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:true});
    if (peer !== activePeer) { stream.getTracks().forEach(track => track.stop()); return; }
    const track = stream.getVideoTracks()[0]; localStream.removeTrack(t); t?.stop(); clearInterval(placeholderTimer); placeholderTimer = null;
    localStream.addTrack(track); hasCamera = true; cameraOn = true;
    track.onended = () => { if (peer === activePeer) { cameraOn = false; hasCamera = false; $('camera').textContent = '▣ Ligar câmera'; publishProfile(); } };
    await replaceVideo(track); videoTile(peer.id, userName, localStream, true); $('camera').textContent = '▣ Câmera ligada'; publishProfile();
  } catch { notice('Não foi possível ligar a câmera para todos. Confira se ela está conectada e autorizada.'); }
  finally { $('camera').disabled = false; }
};
$('screen').onclick = async () => {
  if (displayStream) stopScreen(); else await startScreen();
};
$('copy').onclick = async () => { try { const url = new URL('sala.html', location.href); url.searchParams.set('sala', roomCode); await navigator.clipboard.writeText(url.href); $('copy').textContent = 'Copiado!'; setTimeout(() => $('copy').textContent = 'Copiar convite', 2000); } catch { notice('Não foi possível copiar. Compartilhe o código: ' + roomCode); } };
const diagnostics = document.createElement('details'); diagnostics.id = 'screen-diagnostics'; diagnostics.hidden = true;
diagnostics.innerHTML = '<summary>Status da transmissão</summary><small>Câmera, voz e tela usam a mesma conexão de mídia.</small><div id="screen-diagnostics-list"></div><button type="button" id="screen-diagnostics-copy">Copiar diagnóstico</button> <button type="button" id="audio-playback-resume" hidden>Ativar som recebido</button><small>Não inclui imagens, mensagens, endereços IP ou senhas.</small>';
$('notice').after(diagnostics);
function screenDiagnosticReport() {
  const settings = displayStream?.getVideoTracks()[0]?.getSettings();
  const entries = map => Array.from(map, ([id, health]) => ({participant:members.get(id) || 'Participante',status:health.status,confirmed:health.confirmed === true || health.received === true,compatible:health.compatible,limitsApplied:health.limitsApplied === true,retries:health.retries ?? health.attempt,hasAudio:health.hasAudio === true,audioStats:health.audioStats || null,stats:health.stats || null}));
  return {version:'social-ui-1',transport:'shared-media',browser:navigator.userAgent,connections:Array.from(connectionMonitors,([id,monitor])=>({participant:members.get(id)||'Participante',...monitor.getSnapshot()})),capture:settings ? {width:settings.width,height:settings.height,frameRate:settings.frameRate,displaySurface:settings.displaySurface || null,preferredSurface:captureRequest?.preferredSurface,audio:captureAudioInfo()} : null,playback:{audioContext:audioContext?.state || 'not-created'},sending:entries(screenSendHealth),receiving:entries(screenReceiveHealth)};
}
$('audio-playback-resume').onclick = async () => { try { await audioContext?.resume(); renderScreenDiagnostics(); } catch { notice('O navegador não liberou a reprodução. Confira o volume do site e tente interagir com o controle de volume da transmissão.'); } };
$('screen-diagnostics-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(screenDiagnosticReport(), null, 2)); $('screen-diagnostics-copy').textContent = 'Diagnóstico copiado'; }
  catch { notice('Não foi possível copiar. Envie uma foto do painel Status da transmissão.'); }
};
const chatToggle = document.createElement('button'); chatToggle.id = 'chat-toggle'; chatToggle.textContent = '💬 Chat'; chatToggle.setAttribute('aria-expanded', 'false'); $('meeting').querySelector('.controls').append(chatToggle);
const chatPanel = document.createElement('aside'); chatPanel.id = 'chat-panel'; chatPanel.hidden = true; chatPanel.setAttribute('aria-label', 'Chat da chamada');
chatPanel.innerHTML = '<div class="chat-header"><div><strong>Chat da chamada</strong><small>Mensagens disponíveis durante a sessão</small></div><button type="button" id="chat-close" aria-label="Fechar chat">✕</button></div><div id="chat-messages" class="chat-messages" aria-live="polite"></div><p class="chat-info">Cole com Ctrl+V ou envie uma imagem de até 512 KB.</p><form id="chat-form" class="chat-form"><label class="chat-attach" title="Enviar imagem" aria-label="Escolher imagem">＋<input id="chat-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden></label><input id="chat-input" type="text" maxlength="1000" placeholder="Digite uma mensagem ou cole uma imagem" aria-label="Mensagem"><button type="submit">Enviar</button></form>';
$('meeting').append(chatPanel);
function toggleChat(open) { chatPanel.hidden = !open; chatToggle.setAttribute('aria-expanded', String(open)); if (open) { chatToggle.textContent = '💬 Chat'; $('chat-input').focus(); } }
chatToggle.onclick = () => toggleChat(chatPanel.hidden); $('chat-close').onclick = () => toggleChat(false);
$('chat-form').onsubmit = event => { event.preventDefault(); const input = $('chat-input'), text = input.value.trim(); if (text && sendChat('text', text)) input.value = ''; };
async function sendChatImage(file) {
  if (!file) return;
  if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) { notice('Escolha uma imagem PNG, JPEG, WebP ou GIF.'); return; }
  if (file.size > 512 * 1024 && file.type !== 'image/gif') {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas'), scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.8, 0.6, 0.4, 0.25]) { const compressed = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality)); if (compressed && compressed.size <= 512 * 1024) { file = compressed; break; } }
    } catch { notice('Não foi possível reduzir a imagem. Tente uma imagem menor.'); return; }
    finally { bitmap?.close(); }
  }
  if (file.size > 512 * 1024) { notice('A imagem é muito grande. Tente uma imagem de até 512 KB.'); return; }
  const reader = new FileReader(); reader.onload = () => { if (!sendChat('image', reader.result)) notice('Não foi possível enviar a imagem.'); }; reader.onerror = () => notice('Não foi possível abrir a imagem.'); reader.readAsDataURL(file);
}
$('chat-file').onchange = event => {
  const file = event.target.files[0]; event.target.value = ''; sendChatImage(file);
};
chatPanel.addEventListener('paste', event => {
  const item = Array.from(event.clipboardData?.items || []).find(entry => entry.kind === 'file' && entry.type.startsWith('image/'));
  if (!item) return;
  event.preventDefault(); sendChatImage(item.getAsFile());
});
if (location.pathname.endsWith('/sala.html')) {
  const params = new URLSearchParams(location.search); $('room').value = params.get('sala') || '';
  $('welcome').classList.add('room-entry'); $('welcome').querySelector('.intro').hidden = true;
  $('welcome').querySelector('h2').textContent = params.has('criar') ? 'Criar sua sala' : 'Entrar na chamada';
  $('welcome').querySelector('.card > p').textContent = 'Informe seu ID (nome) para participar.';
  $('welcome').querySelector('label[for="name"]').textContent = 'Seu ID / nome';
  $('create').hidden = true; $('welcome').querySelector('.divider').hidden = true; $('welcome').querySelector('label[for="room"]').hidden = true; $('room').hidden = true;
  $('join').textContent = params.has('criar') ? 'Criar e entrar' : 'Entrar na chamada';
  const avatarPicker = document.createElement('fieldset'); avatarPicker.className = 'avatar-picker';
  const avatarTitle = document.createElement('legend'); avatarTitle.textContent = 'Seu ícone com a câmera desligada'; avatarPicker.append(avatarTitle);
  for (const avatar of AVATARS) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'avatar-choice';
    button.textContent = avatar.icon; button.setAttribute('aria-label', avatar.name); button.title = avatar.name;
    button.setAttribute('aria-pressed', String(avatar.id === selectedAvatar));
    button.onclick = () => {
      selectedAvatar = avatar.id;
      try { safeStorage.setItem('campos-avatar', selectedAvatar); } catch {}
      for (const other of avatarPicker.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button));
    };
    avatarPicker.append(button);
  }
  $('join').before(avatarPicker);
  const prep = document.createElement('div'); prep.className = 'mic-prep';
  const label = document.createElement('label'); label.htmlFor = 'mic-select'; label.textContent = 'Microfone';
  const select = document.createElement('select'); select.id = 'mic-select';
  const defaultOption = document.createElement('option'); defaultOption.value = ''; defaultOption.textContent = 'Microfone padrão'; select.append(defaultOption);
  const test = document.createElement('button'); test.type = 'button'; test.className = 'mic-test'; test.textContent = 'Verificar microfone';
  const status = document.createElement('p'); status.className = 'mic-status'; status.textContent = 'A câmera permanece desligada ao entrar.';
  test.onclick = async () => {
    test.disabled = true; let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio:microphoneConstraints(select.value)});
      const current = stream.getAudioTracks()[0].getSettings().deviceId;
      const devices = await navigator.mediaDevices.enumerateDevices(); select.replaceChildren(defaultOption);
      for (const device of devices.filter(d => d.kind === 'audioinput')) { const option = document.createElement('option'); option.value = device.deviceId; option.textContent = device.label || 'Microfone'; select.append(option); }
      if (current && [...select.options].some(option => option.value === current)) select.value = current;
      status.textContent = 'Microfone acessível. Fale na chamada para testá-lo com outra pessoa.';
    } catch { status.textContent = 'Não foi possível acessar o microfone. Verifique a conexão e as permissões do navegador.'; }
    finally { stream?.getTracks().forEach(track => track.stop()); test.disabled = false; }
  };
  prep.append(label, select, test, status); $('join').before(prep);
}
else {
  $('welcome').querySelector('label[for="name"]').hidden = true; $('name').hidden = true;
  $('welcome').querySelector('.divider').hidden = true; $('welcome').querySelector('label[for="room"]').hidden = true; $('room').hidden = true; $('join').hidden = true;
  $('welcome').querySelector('.card > p').textContent = 'Crie sua sala e convide quem você quiser para jogar e conversar.';
}

// Accounts and preferences are additive: the media connection never waits for
// them, and any account failure leaves a fully working guest call.
const account = window.CamposAccount?.createService({config:window.CAMPOS_ACCOUNTS_CONFIG || {}});
if(account&&window.CamposSocialCalls)socialCalls=window.CamposSocialCalls.get(account);
if (account && window.CamposCallIdentity) callIdentity = window.CamposCallIdentity.create({account,onReference:(reference,actualPeerId)=>{if(peer?.id===actualPeerId){localIdentityReference=reference;publishProfile();void syncSocialRoom();}}});
window.addEventListener('campos-social-resync',()=>{if(peer)publishProfile();});
window.addEventListener('campos-before-social-join',()=>{if(peer)leave({explicit:true,reason:'user'});});
window.addEventListener('pagehide',()=>{void socialCalls?.end();});
const preferences = window.CamposPreferences?.createStore({
  storage:safeStorage,
  writeRemote:(userId, patch) => account.savePreferences(patch,{expectedUserId:userId})
});
const membershipStatus=document.createElement('p');membershipStatus.id='membership-status';membershipStatus.setAttribute('aria-live','polite');membershipStatus.className='membership-status';membershipStatus.hidden=true;document.body.append(membershipStatus);
const unlockSounds=document.createElement('button');unlockSounds.type='button';unlockSounds.textContent='Ativar sons de aviso';unlockSounds.hidden=true;unlockSounds.className='membership-unlock';document.body.append(unlockSounds);
const notificationPlayer=window.CamposNotifications?.createPlayer({getPreferences:()=>preferences?.getSnapshot().values || {soundsEnabled:true,soundVolume:50},onBlocked:()=>{unlockSounds.hidden=false;}});
unlockSounds.onclick=async()=>{if(await notificationPlayer?.unlock())unlockSounds.hidden=true;};
const membershipNotifier=window.CamposNotifications?.createMembershipNotifier({player:notificationPlayer,onNotice:(kind,id)=>{membershipStatus.hidden=false;membershipStatus.textContent=(id===peer?.id?'Você':members.get(id)||'Participante')+(kind==='enter'?' entrou na chamada.':' saiu da chamada.');}});
$('leave').onclick=()=>leave({explicit:true,reason:'user'});
function qualityText(value){
  if(!value)return 'Medindo…';
  const labels={measuring:'Medindo…',unavailable:'Indisponível',disconnected:'Desconectado'};
  if(labels[value.state])return labels[value.state];
  const ping=typeof value.rttMs==='number'?(value.rttMs<1?'<1 ms':Math.round(value.rttMs)+' ms'):'Ping indisponível';
  return ping+(value.state==='poor'?' · Atraso elevado':value.state==='attention'?' · Atenção':'');
}
function renderConnectionQuality(){
  if(!window.CamposConnectionQuality)return;
  for(const [id,monitor] of connectionMonitors){
    const tile=document.getElementById('video-'+id);if(!tile)continue;
    let label=tile.querySelector('.connection-quality');
    if(!label){label=document.createElement('small');label.className='connection-quality';label.title='RTT: tempo de ida e volta. Perda e jitter também afetam a voz; a medição não identifica o culpado.';tile.querySelector('.tile-footer').append(label);}
    const snapshot=monitor.getSnapshot();label.textContent=qualityText(snapshot);label.dataset.quality=snapshot.state;
  }
  const container=document.querySelector('.meeting-head');if(!container)return;
  let summary=$('connection-summary');if(!summary){summary=document.createElement('p');summary.id='connection-summary';summary.setAttribute('aria-live','polite');container.append(summary);}
  const values=[...members.keys()].filter(id=>id!==peer?.id).map(id=>connectionMonitors.get(id)?.getSnapshot()||{state:'measuring',rttMs:null});
  const result=window.CamposConnectionQuality.summarize(values);
  summary.dataset.quality=result.state;
  summary.textContent=result.state==='waiting'?'Aguardando participantes':result.state==='partial'?'Conexão parcialmente medida ('+result.measured+'/'+result.total+')':qualityText({...result,state:result.state});
}
let preferenceOwner = 'guest';
function syncAvatarPicker() {
  for (const button of document.querySelectorAll('.avatar-choice')) {
    const match = AVATARS.find(item => item.name === button.getAttribute('aria-label'));
    button.setAttribute('aria-pressed', String(match?.id === selectedAvatar));
  }
}
function applyAccountProfile(profile) {
  if (!profile) return;
  const name = $('name');
  if (name && document.activeElement !== name) name.value = profile.displayName;
  selectedAvatar = AVATARS.some(item => item.id === profile.avatar) ? profile.avatar : 'gamepad';
  syncAvatarPicker();
}
function applyGuestAvatar() {
  const stored = safeStorage.getItem('campos-avatar');
  selectedAvatar = AVATARS.some(item => item.id === stored) ? stored : 'gamepad';
  syncAvatarPicker();
}
if (preferences) {
  preferences.subscribe(snapshot => window.CamposPreferences.applyTheme(snapshot.values.theme));
  preferences.activateGuest();
  if (account) {
    account.subscribe(snapshot => {
      const owner = snapshot.status === 'authenticated' && snapshot.userId ? snapshot.userId : 'guest';
      if (owner === preferenceOwner) return;
      preferenceOwner = owner;
      if (owner === 'guest') { preferences.activateGuest(); applyGuestAvatar(); return; }
      preferences.activateAccount(owner, snapshot.preferences);
      applyAccountProfile(snapshot.profile);
      if (peer) void registerLocalIdentity();
    });
    account.start();
    if (window.CamposAccountUI) {
      window.CamposAccountUI.mount({
        account, preferences,
        beforeSignOut:async () => { if (peer) leave({explicit:true,reason:'user'}); },
        onPublicProfileChanged:profile => { applyAccountProfile(profile); if (peer) publishProfile(); }
      });
    }
  }
}
