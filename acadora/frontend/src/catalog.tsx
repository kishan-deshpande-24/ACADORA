import {useState} from 'react';
import {Pencil,Plus,Trash2} from 'lucide-react';
import {useData,useSave,type RecordRow,type User,roles,days} from './api';
import {Badge,Empty,Form,Heading,Modal,State,Table,opts,title,type Field,type Option} from './ui';

export const resources={departments:'Departments',academic_years:'Academic years',sections:'Sections',subjects:'Subjects',rooms:'Rooms & labs',periods:'Periods',requirements:'Weekly hours',syllabus:'Syllabus topics',users:'People',eligibility:'Faculty eligibility',availability:'Faculty availability',room_availability:'Room availability'} as const;
type Resource=keyof typeof resources;
const control:Record<string,string[]>={admin:Object.keys(resources),hod:['subjects','requirements','syllabus','users','eligibility','availability'],coordinator:['sections'],faculty:['availability']};
export function catalogLinks(user:User){return (control[user.role]??[]).map(key=>({path:'/catalog/'+key,label:resources[key as Resource]}));}
export function Catalog({resource,user}:{resource:string;user:User}){
  const key=resource as Resource;
  const active=Object.hasOwn(resources,key);
  const canEdit=(control[user.role]??[]).includes(key);
  const allowed=active&&(!['users','eligibility','availability','room_availability'].includes(key)||canEdit||key==='users'&&['coordinator','teacher'].includes(user.role));
  const data=useData('/catalog/'+key,allowed);
  const departments=useData('/catalog/departments',allowed);
  const years=useData('/catalog/academic_years',allowed);
  const sections=useData('/catalog/sections',allowed);
  const subjects=useData('/catalog/subjects',allowed);
  const rooms=useData('/catalog/rooms',allowed);
  const periods=useData('/catalog/periods',allowed);
  const users=useData('/catalog/users',allowed&&['admin','hod'].includes(user.role));
  const save=useSave();
  const [edit,setEdit]=useState<RecordRow|null>(null);
  const [q,setQ]=useState('');
  if(!allowed)return <Empty message="This workspace is unavailable for your role."/>;
  const choice=(key:string,label:string,options:Option[],required=true):Field=>({key,label,options,required});
  const input=(key:string,label=title(key)):Field=>({key,label});
  const number=(key:string,label=title(key),min=0,def?:number):Field=>({key,label,type:'number',min,default:def});
  const flag=(key:string,label:string,def=false):Field=>({key,label,type:'checkbox',default:def});
  const dept = opts(departments.data,d=>d.code+' · '+d.name);
  const section=opts(sections.data,r=>(departments.data?.find(d=>d.id===r.department_id)?.code??'')+' · Sem '+r.semester+' / '+r.name);
  const subject=opts(subjects.data,s=>s.code+' · '+s.name);
  const faculty=user.role==='faculty'?[{value:user.id,label:user.name}]:opts(users.data?.filter(u=>u.role==='faculty'),u=>u.name);
  const day=days.map((label,i)=>({value:i+1,label}));
  const fields:Record<Resource,Field[]>={
    departments:[input('code'),input('name'),flag('active','Active department',true)],
    academic_years:[input('name','Academic year')],
    sections:[choice('department_id','Department',dept),choice('year_id','Academic year',opts(years.data,r=>r.name)),number('semester','Semester',1),input('name','Section name'),number('size','Class size',1)],
    subjects:[input('code'),input('name'),choice('department_id','Owning department',dept),choice('handling_id','Teaching department',dept),input('specialization')],
    rooms:[input('name'),choice('kind','Room type',[{value:'theory',label:'Classroom'},{value:'lab',label:'Laboratory'}]),number('capacity','Seat capacity',1)],
    periods:[choice('day','Day',day),{key:'start_time',label:'Start',type:'time'},{key:'end_time',label:'End',type:'time'},flag('is_break','Break period')],
    requirements:[choice('subject_id','Subject',subject),choice('section_id','Section',section),number('theory','Theory periods',0,0),number('practical','Lab periods',0,0)],
    syllabus:[choice('subject_id','Subject',subject),input('topic')],
    users:[input('name'),{key:'email',label:'Email',type:'email'},choice('role','Role',Object.entries(roles).filter(([r])=>user.role!=='hod'||r==='faculty').map(([value,label])=>({value,label}))),choice('department_id','Department',dept,false),choice('section_id','Section',section,false),{...input('specialization'),required:false},number('workload_limit','Weekly limit',0,18),flag('active','Active account',true),{key:'password',label:edit?.id?'New password (optional)':'Password',type:'password',required:!edit?.id}],
    eligibility:[{key:'subject_ids',label:'Subjects',type:'multiselect',options:subject,required:true},choice('faculty_id','Faculty',faculty)],
    room_availability:[choice('room_id','Room',opts(rooms.data,r=>r.name)),choice('period_id','Period',opts(periods.data,r=>days[r.day-1]+' '+r.start_time.slice(0,5))),flag('available','Available',true)],
    availability:[choice('faculty_id','Faculty',faculty),choice('period_id','Period',opts(periods.data,r=>days[r.day-1]+' '+r.start_time.slice(0,5))),flag('available','Available',true),flag('preferred','Preferred')],
  };
  const form=fields[key];
  const dataset=(data.data??[]).filter(r=>Object.values(r).some(v=>String(v).toLowerCase().includes(q.toLowerCase())));
  const columns=form.filter(f=>f.key!=='password').map(f=>[f.key,f.label,(r:RecordRow)=>{
    if(f.type==='checkbox')return <Badge value={r[f.key]?'yes':'no'}/>;
    return f.options?.find(o=>String(o.value)===String(r[f.key]))?.label??r[f.key]??'—';
  }] as [string,string,(r:RecordRow)=>React.ReactNode]);
  return <><Heading eyebrow="Academic administration" title={resources[key]} description="Manage the records used by the academic workspace." actions={canEdit&&<button className="primary" onClick={()=>setEdit({})}><Plus size={16}/> Add record</button>}/>
    <div className="filterbar"><input aria-label="Filter records" placeholder="Filter records…" value={q} onChange={e=>setQ(e.target.value)}/><span>{dataset.length} records</span></div>
    <State query={data}><Table data={dataset} columns={columns} actions={canEdit?r=>key==='eligibility'?<button className="icon" title="Remove eligibility" disabled={save.isPending} onClick={()=>save.mutate({path:'/catalog/eligibility/'+r.subject_id+'/'+r.faculty_id,method:'delete'})}><Trash2 size={16}/></button>:<><button className="icon" title="Edit record" onClick={()=>setEdit(r)}><Pencil size={16}/></button><button className="icon" title="Delete record" disabled={save.isPending} onClick={()=>{if(confirm('Delete this record?'))save.mutate({path:'/catalog/'+key+'/'+r.id,method:'delete'});}}><Trash2 size={16}/></button></>:undefined}/></State>
    {edit&&<Modal title={(edit.id?'Edit ':'Add ')+resources[key].toLowerCase()} close={()=>setEdit(null)}><Form fields={form} initial={edit} busy={save.isPending} onSubmit={body=>{
      if(key==='users'){for(const f of ['department_id','section_id','specialization']) body[f]=body[f]||null;if(!body.password)delete body.password;}
      const updating=!!edit.id&&key!=='availability';
      save.mutate({path:'/catalog/'+key+(updating?'/'+edit.id:''),method:updating?'put':'post',data:body},{onSuccess:()=>setEdit(null)});
    }}/></Modal>}
  </>;
}
