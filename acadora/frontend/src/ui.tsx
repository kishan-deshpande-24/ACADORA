import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Inbox,TriangleAlert,X} from 'lucide-react';
import {motion} from 'framer-motion';
import {errorMessage,type RecordRow} from './api';

export const title=(value:string)=>value.replaceAll('_',' ').replace(/\b\w/g,l=>l.toUpperCase());
export function Heading({eyebrow,title,description,actions}:{eyebrow?:string;title:string;description?:string;actions?:ReactNode}){
  return <header className="heading"><div>{eyebrow&&<div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description&&<p>{description}</p>}</div>{actions&&<div className="actions">{actions}</div>}</header>;
}
export function Empty({message='There are no records to display.'}:{message?:string}){
  return <div className="empty"><Inbox size={23}/><p>{message}</p></div>;
}
export function State({query,children}:{query:{isPending:boolean;error:unknown;refetch:()=>unknown};children:ReactNode}){
  if(query.isPending)return <div className="panel skeleton" role="status" aria-label="Loading"><i/><i/><i/></div>;
  if(query.error)return <div className="panel error" role="alert"><TriangleAlert size={18}/>{errorMessage(query.error)} <button onClick={()=>void query.refetch()}>Retry</button></div>;
  return <>{children}</>;
}
export function Badge({value}:{value:string}){
  return <span className={'badge '+value.toLowerCase().replaceAll(' ','-')}>{title(value)}</span>;
}
export function Table({data,columns,actions}:{data:RecordRow[];columns:(string|[string,string,(r:RecordRow)=>ReactNode])[];actions?:(r:RecordRow)=>ReactNode}){
  if(!data.length)return <div className="panel"><Empty/></div>;
  return <div className="panel table-wrap"><table><thead><tr>{columns.map(c=><th key={typeof c==='string'?c:c[0]}>{typeof c==='string'?title(c):c[1]}</th>)}{actions&&<th>Actions</th>}</tr></thead><tbody>{data.map((r,i)=><tr key={r.id??i}>{columns.map(c=><td key={typeof c==='string'?c:c[0]}>{typeof c==='string'?r[c]==null?'—':String(r[c]):c[2](r)}</td>)}{actions&&<td><div className="actions">{actions(r)}</div></td>}</tr>)}</tbody></table></div>;
}
export function Modal({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const label=useId();
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} aria-labelledby={label} onCancel={close} onClick={event=>{if(event.target===ref.current)close();}}>
    <motion.div className="modal" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}}><header><h2 id={label}>{title}</h2><button className="icon" aria-label="Close dialog" onClick={close}><X size={19}/></button></header>{children}</motion.div>
  </dialog>;
}
export type Option={value:string|number;label:string};
export type Field={key:string;label:string;type?:string;required?:boolean;options?:Option[];default?:string|number|boolean;min?:number;max?:number};
export function Form({fields,initial={},onSubmit,busy,button='Save changes'}:{fields:Field[];initial?:RecordRow;onSubmit:(value:RecordRow)=>void;busy:boolean;button?:string}){
  const [showPassword,setShowPassword]=useState(false);
  return <form className="form" onSubmit={e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const result=Object.fromEntries(fields.map(f=>{
      const value=f.type==='multiselect'?form.getAll(f.key).map(v=>Number(v)):form.get(f.key);
      return [f.key,f.type==='checkbox'?form.has(f.key):f.type==='number'?value===''?null:Number(value):f.type==='file'?value:f.type==='multiselect'?value:String(value??'')];
    }));
    onSubmit(result);
  }}>
    {fields.map(f=>{
      const value=initial[f.key]??f.default??'';
      const has=(t:string)=>f.type===t;
      return <label key={f.key} className={has('checkbox')?'check':''}>
        {has('checkbox')?<><input name={f.key} type="checkbox" defaultChecked={Boolean(value)}/>{f.label}</>:<>{f.label}{
          has('multiselect')?<div className="multiselect">{f.options?.map(o=><label key={o.value} className="check"><input type="checkbox" name={f.key} value={o.value} defaultChecked={Array.isArray(value)&&value.includes(o.value)}/>{o.label}</label>)}</div>:
          f.options?<select name={f.key} defaultValue={String(value)} required={f.required!==false}><option value="">Select {f.label.toLowerCase()}</option>{f.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:
          has('textarea')?<textarea name={f.key} defaultValue={String(value)} required={f.required!==false} maxLength={f.max??2000}/>:
          has('password')?<div style={{display:'flex',alignItems:'center',gap:6}}><input name={f.key} type={showPassword?'text':'password'} defaultValue={String(value)} required={f.required!==false} min={f.min} max={has('number')?f.max:undefined} maxLength={has('number')?f.max:undefined} step={has('number')?'any':undefined} accept={has('file')?'application/pdf':undefined} style={{flex:1}}/><button type="button" onClick={()=>setShowPassword(!showPassword)} style={{border:'1px solid var(--line)',background:'#fff',borderRadius:'6px',padding:'4px 8px',cursor:'pointer',fontSize:'.75rem'}}>{showPassword?'Hide':'Show'}</button></div>:
          <input name={f.key} type={f.type??'text'} defaultValue={has('file')?undefined:String(value)} required={f.required!==false} min={f.min} max={has('number')?f.max:undefined} maxLength={has('number')?f.max:undefined} step={has('number')?'any':undefined} accept={has('file')?'application/pdf':undefined}/>
        }</>}
      </label>;
    })}
    <div className="form-submit"><button className="primary" disabled={busy}>{busy?'Saving…':button}</button></div>
  </form>;
}
export const opts=(data:RecordRow[]|undefined,label:(r:RecordRow)=>string):Option[]=>(data??[]).map(r=>({value:r.id,label:label(r)}));
