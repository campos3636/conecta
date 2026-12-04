const account=CamposAccount.createService({config:window.CAMPOS_ACCOUNTS_CONFIG||{}});
let storage;try{storage=window.localStorage;}catch{}
const preferences=CamposPreferences.createStore({storage,writeRemote:(owner,patch)=>account.savePreferences(patch,{expectedUserId:owner})});
let owner=null;
account.subscribe(snapshot=>{const next=snapshot.status==='authenticated'?snapshot.userId:'guest';if(next===owner)return;owner=next;if(next==='guest')preferences.activateGuest();else preferences.activateAccount(next,snapshot.preferences);});
preferences.subscribe(snapshot=>CamposPreferences.applyTheme(snapshot.values.theme));
CamposAccountUI.mount({account,preferences,loginPage:true});
account.start();
