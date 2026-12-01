import {lazy,Suspense,useEffect,useState} from 'react';
import {ArrowRight,Cable,Check,LogOut,ShieldCheck,Users} from 'lucide-react';
import {errorMessage} from './api';
import {Busy,ConnectorLogo} from './components';
import Connections from './Connections';
import AuthorizedBrowsers from './AuthorizedBrowsers';
import ChangePassword from './ChangePassword';
import type {Auth,Connection,Preferences} from './types';
import PlayerSettingsPanel from './PlayerSettingsPanel';
import AppearanceSettingsPanel from './AppearanceSettingsPanel';
import './settings-dashboard.css';
const Accounts=lazy(()=>import('./Accounts'));
type Section='account'|'connections'|'browsers'|'profiles'|'appearance'|'playback'|'accounts';
const sections: {id:Section;label:string;description:string}[]=[
  {id:'account',label:'Account',description:'Your account details and screen shortcuts.'},
  {id:'appearance',label:'Appearance',description:'Theme, poster cards, Home layout and the order of your Home rows.'},
  {id:'playback',label:'Player',description:'Playback, gestures, languages, subtitle style and source autoplay.'},
  {id:'browsers',label:'Browsers',description:'Review which browsers can access your account or control a screen.'},
  {id:'connections',label:'Connections',description:'Manage your connected services and libraries.'},
  {id:'profiles',label:'Profiles',description:'Switch profiles or manage your personal spaces.'},
  {id:'accounts',label:'Household accounts',description:'Manage accounts and shared library access.'},
];
function sectionFromUrl(owner:boolean):Section {
  const requested=new URLSearchParams(location.search).get('section');
  return sections.find(item=>item.id===requested&&(item.id!=='accounts'||owner))?.id||'account';
}
export default function SettingsDashboard({auth,connections,preferences,preferencesBusy,preferencesReady,profileBusy,onAutoplay,onReloadPreferences,onRemovedCurrent,onReloadConnections,onBrowse,onManageProfiles,onSwitchProfile,onRemote,onPairPhone,onHistory,onSignOut,onToast,initialConnection,onInitialUsed,phone,onFullscreen}: {
  auth:Auth;connections:Connection[];preferences:Preferences;preferencesBusy:boolean;preferencesReady:boolean;profileBusy:boolean;
  onReloadPreferences:()=>Promise<void>;
  onAutoplay:(value:boolean)=>Promise<void>;onRemovedCurrent:()=>Promise<void>;onReloadConnections:()=>Promise<void>;onBrowse:(connection:Connection)=>void;
  onManageProfiles:()=>void;onSwitchProfile:(id:string)=>Promise<void>;onRemote:()=>void;onPairPhone:()=>void;onHistory:()=>void;onSignOut:()=>Promise<void>;onToast:(value:string)=>void;
  initialConnection?:string;onInitialUsed:()=>void;phone:boolean;onFullscreen:()=>void;
}) {
  const owner=auth.user?.role==='owner';
  const [section,setSection]=useState<Section>(()=>sectionFromUrl(owner));
  const [changingPassword,setChangingPassword]=useState(false);
  const identity=`${auth.user?.id}:${auth.activeProfileId}`;
  useEffect(()=>{
    function restoreSection(){
      if(new URLSearchParams(location.search).get('view')!=='settings')return;
      const next=sectionFromUrl(owner);
      setSection(next);
      const url=new URL(location.href);
      if(url.searchParams.get('section')!==next){
        url.searchParams.set('section',next);
        history.replaceState(history.state,'',url.pathname+url.search+url.hash);
      }
    }
    restoreSection();
    window.addEventListener('popstate',restoreSection);
    return()=>window.removeEventListener('popstate',restoreSection);
  },[owner]);
  function selectSection(next:Section){
    if(next===section)return;
    const url=new URL(location.href);
    url.searchParams.set('view','settings');
    url.searchParams.set('section',next);
    history.pushState(history.state,'',url.pathname+url.search+url.hash);
    setSection(next);
  }
  if(!auth.user)return null;
  const user=auth.user,canManage=user.canManageConnections??owner;
  const currentSection=sections.find(item=>item.id===section)!;
  const profile=auth.profiles.find(p=>p.id===auth.activeProfileId);
  const playbackPanel=<PlayerSettingsPanel identity={identity} profileName={profile?.name||'your profile'} preferences={preferences} preferencesBusy={preferencesBusy} preferencesReady={preferencesReady} onAutoplay={onAutoplay} onReloadPreferences={onReloadPreferences} onHistory={onHistory}/>;
  const connectionsPanel=<article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Cable size={21}/><div><h2>Your connections</h2><p>{canManage?'Your personal connections and libraries shared with you.':'Libraries shared with your account.'}</p></div></div>
    {connections.map(c=><div className="dashboard-connection" key={c.id}><ConnectorLogo type={c.type}/><div><strong>{c.name}</strong><small>{c.configured?'Connected':'Setup needed'}</small></div><button className="button ghost small" onClick={()=>onBrowse(c)}>Browse</button></div>)}
    {!connections.length&&<p className="form-help">{canManage?'Connect a library to make this space yours.':'Your server owner can share libraries with you.'}</p>}
  </article>;
  return <section className="page-section settings-dashboard"><div className="page-heading"><div><span className="eyebrow">Settings</span><h1>{currentSection.label}</h1><p>{currentSection.description}</p></div>{section==='account'&&<button className="button ghost small" onClick={()=>void onSignOut().catch(e=>onToast(errorMessage(e)))}><LogOut size={16}/>Sign out</button>}{section==='connections'&&canManage&&<span className="count-pill"><Cable size={16}/>{connections.length} connected</span>}</div>
    <nav className="dashboard-section-nav" aria-label="Settings sections">{sections.filter(item=>item.id!=='accounts'||owner).map(({id,label})=><button type="button" key={id} aria-current={section===id?'page':undefined} onClick={()=>selectSection(id)}>{label}</button>)}</nav>
    {section==='account'&&<article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><ShieldCheck size={21}/><div><h2>Your account</h2><p>Your sign-in and screen controls.</p></div></div><div className="dashboard-account"><span className="avatar">{user.name.slice(0,1).toUpperCase()}</span><div><strong>{user.name}</strong><small>{user.username}{user.email?` · ${user.email}`:''}</small><span className="dashboard-account-role">{owner?'Server owner':canManage?'Personal account':'Household member'}</span></div></div>{phone&&<div className="dashboard-setting"><span><strong>Phone remote</strong><small>Open the controls on your phone and reconnect to an authorized screen.</small></span><button className="button ghost small" onClick={onRemote}>Open remote</button></div>}{owner&&<div className="dashboard-setting"><span><strong>Password</strong><small>Change the password you use to sign in. Other browsers will be signed out.</small></span><button className="button ghost small" onClick={()=>setChangingPassword(true)}>Change password</button></div>}<div className="dashboard-setting"><span><strong>Pair a phone with this screen</strong><small>Show a QR code on the device that will play your videos.</small></span><button className="button ghost small" onClick={onPairPhone}>Show pairing QR</button></div><div className="dashboard-setting"><span><strong>Fullscreen browser</strong><small>Open TesPlay through Theater on your Tesla screen.</small></span><button className="button ghost small" onClick={onFullscreen}>Open in fullscreen</button></div></article>}
    {changingPassword&&<ChangePassword onClose={()=>setChangingPassword(false)} onChanged={ended=>{setChangingPassword(false);onToast(ended?`Password changed. ${ended} other sign-in${ended===1?' was':'s were'} ended.`:'Password changed.');}}/>}
    {section==='appearance'&&<AppearanceSettingsPanel connections={connections} profileName={profile?.name||'your profile'}/>}
    {section==='playback'&&playbackPanel}
    {section==='profiles'&&<article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Users size={21}/><div><h2>Your profiles</h2><p>Separate watchlists, history and playback preferences.</p></div></div>{auth.profiles.map(p=><div className="dashboard-profile" key={p.id}><span className="avatar" style={{background:p.color}}>{p.name.slice(0,1).toUpperCase()}</span><div><strong>{p.name}</strong><small>{p.id===auth.activeProfileId?'Selected profile':'Personal list and history'}</small></div>{p.id===auth.activeProfileId?<Check size={19}/>:<button className="button ghost small" disabled={profileBusy} onClick={()=>void onSwitchProfile(p.id)}>Switch</button>}</div>)}<button className="text-button dashboard-history" onClick={onManageProfiles}>Add or remove profiles<ArrowRight size={16}/></button></article>}
    {section==='accounts'&&owner&&<Suspense fallback={<Busy label="Loading household accounts…"/>}><Accounts connections={connections} onToast={onToast}/></Suspense>}
    {section==='connections'&&(canManage?<div className="dashboard-full-connections"><Connections embedded connections={connections} onRefresh={onReloadConnections} onBrowse={onBrowse} initialType={initialConnection} onInitialUsed={onInitialUsed} preview={false} onSignIn={()=>{}}/></div>:connectionsPanel)}
    {section==='browsers'&&<AuthorizedBrowsers onRemovedCurrent={onRemovedCurrent}/>}
    <div className="settings-foot"><span>TesPlay · Your screen. Your stories.</span></div>
  </section>;
}
