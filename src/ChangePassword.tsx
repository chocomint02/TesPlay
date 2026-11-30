import {useState} from 'react';
import {api,errorMessage} from './api';
import {Modal} from './components';
import {passwordChangeProblem} from './password-change';

export default function ChangePassword({onClose,onChanged}:{onClose:()=>void;onChanged:(endedSessions:number)=>void}) {
  const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirm,setConfirm]=useState('');
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  return <Modal title="Change password" onClose={()=>{if(!saving)onClose();}}>
    <form className="account-form" onSubmit={async e=>{
      e.preventDefault();
      const problem=passwordChangeProblem(current,next,confirm);
      if(problem){setError(problem);return;}
      setSaving(true);setError('');
      try{const result=await api<{endedSessions:number}>('/account/password',{currentPassword:current,newPassword:next});onChanged(result.endedSessions);}
      catch(err){setError(errorMessage(err));setSaving(false);}
    }}>
      <label>Current password<input type="password" required maxLength={256} value={current} onChange={e=>setCurrent(e.target.value)} autoComplete="current-password" autoFocus/></label>
      <label>New password<input type="password" required minLength={12} maxLength={256} value={next} onChange={e=>setNext(e.target.value)} autoComplete="new-password" placeholder="At least 12 characters"/></label>
      <label>Confirm new password<input type="password" required minLength={12} maxLength={256} value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="new-password"/></label>
      <p className="form-help">This browser stays signed in. Every other browser, screen and paired phone is signed out.</p>
      {error&&<div className="form-error" role="alert">{error}</div>}
      <div className="form-actions"><button className="button" disabled={saving}>{saving?'Changing…':'Change password'}</button><button type="button" className="button ghost" disabled={saving} onClick={onClose}>Cancel</button></div>
    </form>
  </Modal>;
}
