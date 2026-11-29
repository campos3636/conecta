(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CamposPreferences = api;
})(typeof globalThis === 'object' ? globalThis : this, function() {
  const THEMES = [
    {id:'green',label:'Verde'}, {id:'purple',label:'Roxo'}, {id:'blue',label:'Azul'},
    {id:'cyan',label:'Ciano'}, {id:'teal',label:'Turquesa'}, {id:'yellow',label:'Amarelo'},
    {id:'orange',label:'Laranja'}, {id:'red',label:'Vermelho'}, {id:'pink',label:'Rosa'},
    {id:'gray',label:'Cinza'}
  ];
  const IDS = THEMES.map(item => item.id);
  const DEFAULT = Object.freeze({theme:'green',soundsEnabled:true,soundVolume:50});
  const GUEST_KEY = 'campos-calls-guest-preferences-v1';

  function normalizePreferences(value) {
    const source = value && typeof value === 'object' ? value : {};
    const theme = IDS.includes(source.theme) ? source.theme : DEFAULT.theme;
    const soundsEnabled = typeof source.soundsEnabled === 'boolean' ? source.soundsEnabled : DEFAULT.soundsEnabled;
    const soundVolume = Number.isInteger(source.soundVolume) ? Math.max(0,Math.min(100,source.soundVolume)) : DEFAULT.soundVolume;
    return {theme,soundsEnabled,soundVolume};
  }

  function applyTheme(id, target) {
    const element = target || (typeof document !== 'undefined' ? document.documentElement : null);
    const theme = normalizePreferences({theme:id}).theme;
    if (element?.dataset) element.dataset.theme = theme;
    return theme;
  }

  function createStore({storage, writeRemote} = {}) {
    const remote = typeof writeRemote === 'function' ? writeRemote : async () => { throw new Error('REMOTE_UNAVAILABLE'); };
    const listeners = new Set();
    let snapshot = {owner:'guest',values:{...DEFAULT},saveState:'idle'};
    let generation = 0, intent = 0, queue = Promise.resolve();

    function getSnapshot() {
      return {owner:snapshot.owner,values:{...snapshot.values},saveState:snapshot.saveState};
    }
    function publish(next) {
      snapshot = next;
      const copy = getSnapshot();
      for (const listener of [...listeners]) { try { listener(copy); } catch { /* A broken view must not break saved preferences. */ } }
    }
    function readGuest() {
      try { const raw = storage?.getItem(GUEST_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
    }
    function writeGuest(values) {
      try { storage?.setItem(GUEST_KEY,JSON.stringify(values)); return true; } catch { return false; }
    }

    function activateGuest() {
      generation++; intent++;
      publish({owner:'guest',values:normalizePreferences(readGuest()),saveState:'idle'});
    }
    function activateAccount(userId, values) {
      generation++; intent++;
      publish({owner:userId,values:normalizePreferences(values),saveState:'idle'});
    }
    function set(patch) {
      const owner = snapshot.owner, gen = generation;
      const values = normalizePreferences({...snapshot.values,...(patch && typeof patch === 'object' ? patch : {})});
      const changed = Object.fromEntries(Object.keys(DEFAULT).filter(key => Object.prototype.hasOwnProperty.call(patch || {},key)).map(key => [key,values[key]]));
      const seq = ++intent;
      publish({owner,values,saveState:'saving'});
      if (owner === 'guest') {
        const saved = writeGuest(values);
        if (gen === generation) publish({owner,values,saveState:saved ? 'saved' : 'error'});
        return Promise.resolve({saved});
      }
      const run = queue.then(async () => {
        if (gen !== generation) return {saved:false};
        try {
          const confirmed = normalizePreferences({...values,...await remote(owner,changed)});
          if (gen !== generation) return {saved:false};
          if (seq === intent) publish({owner,values:confirmed,saveState:'saved'});
          return {saved:true};
        } catch {
          if (gen === generation && seq === intent) publish({owner,values:snapshot.values,saveState:'error'});
          return {saved:false};
        }
      });
      queue = run.then(() => undefined,() => undefined);
      return run;
    }
    function subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      listener(getSnapshot());
      return () => listeners.delete(listener);
    }
    return {getSnapshot,activateGuest,activateAccount,set,subscribe};
  }

  return {THEMES,DEFAULT,GUEST_KEY,normalizePreferences,applyTheme,createStore};
});
