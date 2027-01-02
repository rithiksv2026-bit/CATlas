import React,{useEffect,useState} from 'react';
import {Eye,EyeOff} from 'lucide-react';

export function PasswordInput(props:React.InputHTMLAttributes<HTMLInputElement>) {
  const [visible,setVisible]=useState(false);
  useEffect(()=>{if(props.value==='')setVisible(false);},[props.value]);
  return <div className="relative">
    <input {...props} type={visible?'text':'password'} className={`input pr-12 ${props.className || ''}`}/>
    <button type="button" aria-label={visible?'Hide password':'Show password'} aria-pressed={visible}
      onClick={()=>setVisible(v=>!v)} className="icon-btn absolute right-0.5 top-1/2 -translate-y-1/2">
      {visible?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}
    </button>
  </div>;
}
