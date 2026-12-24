import {useState} from 'react';
import {Download,Printer,Sparkles} from 'lucide-react';
import {useData,useSave,download,days,today,type RecordRow,type User} from './api';
import {Badge,Form,Heading,Modal,State,opts} from './ui';

import {TimetableSheet,type Sheet} from './timetable-sheet';

export function Schedule({user}:{user:User}){
  const admin=user.role==='admin';
  const [filter,setFilter]=useState<Record<string,string>>({});
  const [mode,setMode]=useState('weekly');
  const [date,setDate]=useState(today());
  const [compare,setCompare]=useState('');
  const [edit,setEdit]=useState<RecordRow|null>(null);
  const [search,setSearch]=useState('');
  const versions=useData('/timetable/versions');
  const departments=useData('/catalog/departments');
  const sections=useData('/catalog/sections');
  const years=useData('/catalog/academic_years');
  const rooms=useData('/catalog/rooms');
  const users=useData('/catalog/users',['admin','hod'].includes(user.role));
  const periods=useData('/catalog/periods',admin);
  const save=useSave();
  const qs=new URLSearchParams(Object.entries({...filter,layout:'sheet',search:search.trim(),...(mode==='daily'&&date?{date}:{})}).filter(([,v])=>v));
  const query=useData<Sheet|null>('/timetable?'+qs);
  const alternate=new URLSearchParams(qs);
  alternate.set('version',compare);
  const other=useData<Sheet|null>('/timetable?'+alternate,!!compare);
  const selected=versions.data?.find(v=>String(v.id)===filter.version);
  const controls: [string,string,{value:number|string;label:string}[]][]=[
    ['version','Version',opts(versions.data,r=>'Version '+r.id+' · '+r.status)],
    ['department','Department',opts(departments.data,r=>r.code)],
    ['section','Section',opts(sections.data,r=>r.semester+r.name+' · '+(departments.data?.find(d=>d.id===r.department_id)?.code??''))],
    ['year','Academic year',opts(years.data,r=>r.name)],['semester','Semester',[1,2,3,4,5,6,7,8,9,10,11,12].map(v=>({value:v,label:String(v)}))],
    ['room','Room or lab',opts(rooms.data,r=>r.name)],
  ];
  if(['admin','hod'].includes(user.role))controls.push(['faculty','Faculty',opts(users.data?.filter(r=>r.role==='faculty'),r=>r.name)]);
  return <>
    <Heading eyebrow="Scheduling" title="Timetable" description="View scheduled classes, laboratories, and date-specific coverage." actions={admin&&<button className="primary" disabled={save.isPending} onClick={()=>save.mutate({path:'/timetable/generate'},{onSuccess:result=>{setFilter({version:String(result.id)});setMode('weekly');}})}><Sparkles size={16}/>{save.isPending?'Processing…':'Generate timetable'}</button>}/>
    <section className="panel schedule-tools"><div className="actions">
      <div className="segmented"><button className={mode==='weekly'?'selected':''} onClick={()=>setMode('weekly')}>Weekly</button><button className={mode==='daily'?'selected':''} onClick={()=>setMode('daily')}>Daily</button></div>
      {mode==='daily'&&<input type="date" aria-label="Timetable date" value={date} onChange={e=>setDate(e.target.value)}/>}
      <button disabled={!query.data?.count} onClick={()=>download('/timetable?'+qs+'&export=xlsx','acadora-timetable.xlsx')}><Download size={15}/> Excel</button>
      <button disabled={!query.data?.count} onClick={()=>window.print()}><Printer size={15}/> Print / PDF</button>
    </div><div className="filterbar">{controls.map(([key,label,options])=><select key={key} aria-label={label} value={filter[key]??''} onChange={e=>setFilter({...filter,[key]:e.target.value})}><option value="">{key==='version'?'Published timetable':'All '+label.toLowerCase()}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
      <input aria-label="Search timetable" placeholder="Find a subject or room…" maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/>
      {!!versions.data?.length&&<select aria-label="Compare version" value={compare} onChange={e=>setCompare(e.target.value)}><option value="">Compare version</option>{versions.data.map(v=><option key={v.id} value={v.id}>Version {v.id} · {v.status}</option>)}</select>}
    </div></section>
    {(admin||user.role==='hod')&&selected&&<div className="panel version"><div><strong>Version {selected.id}</strong> <Badge value={selected.status}/></div><div className="actions">
      {selected.status==='draft'&&admin&&<button disabled={save.isPending} onClick={()=>save.mutate({path:'/timetable/versions/'+selected.id+'/review'})}>Submit for review</button>}
      {selected.status==='review'&&admin&&<button disabled={save.isPending} onClick={()=>save.mutate({path:'/timetable/versions/'+selected.id+'/return'})}>Return to draft</button>}
      {selected.status==='review'&&user.role==='hod'&&<button className="primary" disabled={save.isPending} onClick={()=>save.mutate({path:'/timetable/versions/'+selected.id+'/publish'})}>Approve & publish timetable</button>}
    </div></div>}
    <State query={query}><TimetableSheet sheet={query.data} edit={admin&&selected?.status==='draft'?setEdit:undefined}/></State>
    {!!compare&&<section className="sheet-comparison"><h2 className="section-title">Comparison · Version {compare}</h2><State query={other}>
      <TimetableSheet sheet={other.data}/>
    </State></section>}
    {edit&&<Modal title="Edit scheduled period" close={()=>setEdit(null)}><p className="muted">{edit.subject} · {edit.department} {edit.semester}{edit.section}</p><Form initial={edit} busy={save.isPending} fields={[
      {key:'faculty_id',label:'Faculty',options:opts(users.data?.filter(u=>u.role==='faculty'),u=>u.name)},
      {key:'period_id',label:'Period',options:opts(periods.data?.filter(p=>!p.is_break),p=>days[p.day-1]+' '+p.start_time.slice(0,5))},
      {key:'room_id',label:'Room',options:opts(rooms.data?.filter(r=>r.kind===edit.kind),r=>r.name)},
    ]} onSubmit={data=>save.mutate({path:'/timetable/entry/'+edit.id,method:'patch',data},{onSuccess:()=>setEdit(null)})}/></Modal>}
  </>;
}
