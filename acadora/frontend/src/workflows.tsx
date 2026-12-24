import {useState} from 'react';
import {Bell,Plus} from 'lucide-react';
import {useData,useSave,download,days,today,type RecordRow,type User} from './api';
import {Badge,Empty,Form,Heading,Modal,State,Table,opts,title,type Field} from './ui';

const note:Field={key:'remarks',label:'Remarks',type:'textarea',required:false,max:500};
type Review={id:number;approve:boolean};
function ReviewModal({review,path,close}:{review:Review;path:string;close:()=>void}){
  const save=useSave();
  return <Modal title={review.approve?'Approve submission':'Reject submission'} close={close}><Form fields={[note]} busy={save.isPending} button={review.approve?'Approve':'Reject'} onSubmit={data=>save.mutate({path:path+'/'+review.id+'/decision',data:{...data,approve:review.approve}},{onSuccess:close})}/></Modal>;
}
function ReviewActions({id,choose}:{id:number;choose:(review:Review)=>void}){
  return <><button onClick={()=>choose({id,approve:true})}>Approve</button><button className="danger" onClick={()=>choose({id,approve:false})}>Reject</button></>;
}
export function Leaves({user}:{user:User}){
  const query=useData('/leaves'),save=useSave();
  const [create,setCreate]=useState(false);
  const [review,setReview]=useState<Review|null>(null);
  return <><Heading eyebrow="Faculty operations" title="Leave requests" description="Submit requests, review decisions, and track affected classes." actions={user.role==='faculty'&&<button className="primary" onClick={()=>setCreate(true)}><Plus size={16}/> Request leave</button>}/>
    <State query={query}><Table data={query.data??[]} columns={['faculty','type','start_date','end_date','reason',['status','Status',r=><Badge value={r.status}/>],'remarks']} actions={r=><>
      {r.has_attachment&&user.role!=='coordinator'?<button onClick={()=>download('/leaves/'+r.id+'/attachment','supporting-document.pdf')}>PDF</button>:null}
      {r.status==='pending'&&(['hod','admin'].includes(user.role)?<ReviewActions id={r.id} choose={setReview}/>:user.role==='faculty'&&<button disabled={save.isPending} onClick={()=>save.mutate({path:'/leaves/'+r.id+'/cancel'})}>Cancel request</button>)}
    </>}/></State>
    {create&&<Modal title="Request leave" close={()=>setCreate(false)}><Form busy={save.isPending} button="Submit request" fields={[
      {key:'type',label:'Leave type',options:['Personal','Medical','Official'].map(value=>({value,label:value}))},
      {key:'start_date',label:'First day',type:'date',default:today()},{key:'end_date',label:'Last day',type:'date',default:today()},
      {key:'reason',label:'Reason',type:'textarea',max:1000},{key:'attachment',label:'Supporting PDF (optional, up to 2 MB)',type:'file',required:false},
    ]} onSubmit={data=>{
      const form=new FormData();
      for(const [key,value] of Object.entries(data)) if(key!=='attachment'||value instanceof File&&value.size>0)form.append(key,value);
      save.mutate({path:'/leaves',data:form},{onSuccess:()=>setCreate(false)});
    }}/></Modal>}
    {review&&<ReviewModal review={review} path="/leaves" close={()=>setReview(null)}/>}
  </>;
}
export function Coverage({user}:{user:User}){
  const query=useData('/substitutes'),save=useSave();
  const [edit,setEdit]=useState<RecordRow|null>(null);
  const [show,setShow]=useState('all');
  const manage=['admin','hod','coordinator'].includes(user.role);
  const items=(query.data??[]).filter(r=>show==='all'||(r.cancelled?'cancelled':r.substitute_id?'assigned':'pending')===show);
  return <><Heading eyebrow="Faculty operations" title="Substitutions" description="Review affected sessions and assign eligible, available faculty."/>
    <div className="filterbar"><select aria-label="Coverage status" value={show} onChange={e=>setShow(e.target.value)}>{['all','pending','assigned','cancelled'].map(s=><option key={s} value={s}>{title(s)}</option>)}</select></div>
    <State query={query}><Table data={items} columns={['class_date','start_time','subject','section','room','absent','substitute',['status','Status',r=><Badge value={r.cancelled?'cancelled':r.substitute_id?'assigned':'pending'}/>]]} actions={manage?r=><button onClick={()=>setEdit(r)}>Manage coverage</button>:undefined}/></State>
    {edit&&<Modal title="Manage coverage" close={()=>setEdit(null)}>
      <p className="muted">{edit.subject} · {edit.class_date} · {edit.start_time.slice(0,5)} · {edit.room}</p>
      {!edit.eligible?.length&&<p className="muted">No eligible faculty are available for this period.</p>}
      <Form initial={{...edit,state:edit.cancelled?'cancelled':edit.substitute_id?String(edit.substitute_id):'pending'}} fields={[{key:'state',label:'Coverage decision',options:[{value:'pending',label:'Awaiting substitute'},{value:'cancelled',label:'Cancel class'},...(edit.eligible??[]).map((r:RecordRow)=>({value:r.id,label:r.name}))]}]} busy={save.isPending} onSubmit={data=>{
        const numeric=Number(data.state);
        save.mutate({path:'/substitutes/'+edit.id,method:'patch',data:{substitute_id:Number.isInteger(numeric)?numeric:null,cancelled:data.state==='cancelled'}},{onSuccess:()=>setEdit(null)});
      }}/>
    </Modal>}
  </>;
}
export function Activities({user}:{user:User}){
  const query=useData('/activities'), save=useSave();
  const [create,setCreate]=useState(false);
  const [date,setDate]=useState(today());
  const [entry,setEntry]=useState('');
  const [review,setReview]=useState<Review|null>(null);
  const [detail,setDetail]=useState<RecordRow|null>(null);
  const [loc,setLoc]=useState<{lat:number;lng:number}|null>(null);
  const [locErr,setLocErr]=useState<string|null>(null);
  const sessions=useData('/timetable?date='+date,create&&!!date);
  const syllabus=useData('/catalog/syllabus',create);
  const session=sessions.data?.find(r=>String(r.id)===entry);
  const periods=opts(sessions.data?.filter(r=>!r.change||r.change.substitute_id===user.id&&!r.change.cancelled),r=>r.start_time.slice(0,5)+' · '+r.subject+' · '+r.department+' '+r.section);
  const canSubmit=user.role==='cr';
  const pendingForMe=query.data?.filter(r=>{
    if(user.role==='faculty')return r.stage==='faculty'&&(r.faculty_id===user.id||r.substitute_id===user.id);
    if(user.role==='teacher')return r.stage==='teacher';
    if(user.role==='coordinator')return r.stage==='coordinator';
    if(user.role==='hod')return r.stage==='hod';
    return false;
  })??[];
  const locBadge=(r:RecordRow)=>{
    if(r.location_verified)return <span style={{color:'#256148'}}>✓ Verified</span>;
    if(r.latitude)return <span style={{color:'#a24242'}}>✗ Outside range</span>;
    return <span>—</span>;
  };
  const stageActions=(r:RecordRow)=>(
    <>
      <button onClick={()=>setDetail(r)}>Details</button>
      {r.stage==='faculty'&&user.role==='faculty'&&<ReviewActions id={r.id} choose={setReview}/>}
      {r.stage==='teacher'&&user.role==='teacher'&&<ReviewActions id={r.id} choose={setReview}/>}
      {r.stage==='coordinator'&&user.role==='coordinator'&&<ReviewActions id={r.id} choose={setReview}/>}
      {r.stage==='hod'&&user.role==='hod'&&<ReviewActions id={r.id} choose={setReview}/>}
    </>
  );
  return <><Heading eyebrow="Academic delivery" title="Work Done" description="CR submits after each class → Faculty → Class Teacher → Year Coordinator → HOD approval chain." actions={canSubmit&&<button className="primary" onClick={()=>{setLoc(null);setLocErr(null);setCreate(true)}}><Plus size={16}/> Submit Work Done</button>}/>
    <div className="filterbar"><span>{pendingForMe.length} pending your approval</span></div>
    <State query={query}><Table data={query.data??[]} columns={['class_date','start_time','faculty','subject','section','topic',['stage','Stage',r=><Badge value={r.stage}/>],['loc','Location',locBadge]]} actions={stageActions}/></State>
    {create&&<Modal title="Submit Work Done (CR)" close={()=>setCreate(false)}>
      <div className="form preform"><label>Date<input type="date" value={date} onChange={e=>{setDate(e.target.value);setEntry('');}}/></label>
      <label>Assigned period<select value={entry} onChange={e=>setEntry(e.target.value)}><option value="">Select period</option>{periods.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label></div>
      {date&&<State query={sessions}>{!periods.length&&<Empty message="No assigned sessions on this date."/>}</State>}
      {session&&<div style={{marginTop:12}}><button className="primary" onClick={()=>{
        if(!navigator.geolocation){setLocErr('Geolocation not supported by your browser.');return;}
        setLocErr(null);
        navigator.geolocation.getCurrentPosition(pos=>{
          setLoc({lat:pos.coords.latitude,lng:pos.coords.longitude});
        },err=>{setLocErr(err.message||'Location access denied.');}, {enableHighAccuracy:true, timeout:10000});
      }} style={{background:'#fff',border:'1px solid var(--line)',color:'var(--navy)',padding:'8px 12px',borderRadius:'9px',cursor:'pointer'}}><span>📍</span> Use current location</button>
      {loc&&<p style={{fontSize:'.8rem',color:'#256148',marginTop:6}}>Location captured: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}</p>}
      {locErr&&<p style={{fontSize:'.8rem',color:'#a24242',marginTop:6}}>{locErr}</p>}</div>}
      {session&&loc&&<Form key={entry} busy={save.isPending} button="Submit to faculty" fields={[
        {key:'unit_id',label:'Syllabus topic',options:opts(syllabus.data?.filter(r=>r.subject_id===session.subject_id),r=>r.topic)},
        {key:'method',label:'Teaching method'},{key:'assignment',label:'Assignment or activity',type:'textarea',required:false,max:1000},note,
      ]} onSubmit={data=>save.mutate({path:'/activities',data:{...data,entry_id:entry,class_date:date,latitude:loc.lat,longitude:loc.lng}},{onSuccess:()=>{setCreate(false);setEntry('');setLoc(null);}})}/>}
    </Modal>}
    {review&&<ReviewModal review={review} path="/activities" close={()=>setReview(null)}/>}
    {detail&&<Modal title={detail.topic} close={()=>setDetail(null)}><div className="details"><p><strong>Section</strong>{detail.section}</p><p><strong>Date</strong>{detail.class_date}</p><p><strong>Time</strong>{detail.start_time}</p><p><strong>Teaching method</strong>{detail.method}</p><p><strong>Assignment</strong>{detail.assignment||'—'}</p><p><strong>Remarks</strong>{detail.remarks||'—'}</p>
      {detail.latitude&&<p><strong>Location</strong>{detail.latitude.toFixed(6)}, {detail.longitude.toFixed(6)} · {detail.location_verified?'✓ Within 50m':'✗ Outside 50m range'}</p>}
      <h3>Approval history</h3>{detail.history?.length?detail.history.map((h:RecordRow,i:number)=><p key={i}><strong>{h.reviewer} · {title(h.stage)}</strong>{h.decision?'Approved':'Rejected'}{h.remarks?' · '+h.remarks:''}</p>):<p>Awaiting first approval.</p>}</div></Modal>}
  </>;
}
export function Progress(){
  const query=useData('/progress');
  return <><Heading eyebrow="Academic delivery" title="Syllabus progress" description="Completion reflects distinct topics approved by the department head."/>
    <State query={query}><Table data={query.data??[]} columns={['department','semester','section','subject','completed','total',['progress','Completion',r=>{
      const percent=r.total?Math.round(r.completed/r.total*100):0;
      return <div className="progress"><progress value={percent} max={100}/><span>{percent}%</span></div>;
    }]]}/></State>
  </>;
}
export function Workloads(){
  const [version,setVersion]=useState('');
  const versions=useData('/timetable/versions');
  const query=useData('/workloads'+(version?'?version='+version:''));
  return <><Heading eyebrow="Faculty operations" title="Faculty workload" description="Compare weekly teaching and lab assignments with each faculty member’s limit."/>
    <div className="filterbar"><select aria-label="Workload version" value={version} onChange={e=>setVersion(e.target.value)}><option value="">Current published version</option>{versions.data?.filter(v=>['published','archived'].includes(v.status)).map(v=><option key={v.id} value={v.id}>Version {v.id} · {v.status}</option>)}</select></div>
    <State query={query}><Table data={query.data??[]} columns={['name','department','specialization','subjects','sections','theory','practical','total','workload_limit','remaining',['status','Status',r=><Badge value={r.remaining<0?'overloaded':r.total<r.workload_limit/2?'underutilized':'within limit'}/>]]}/></State>
  </>;
}
export function Announcements({user}:{user:User}){
  const query=useData('/announcements'),save=useSave();
  const [create,setCreate]=useState(false);
  return <><Heading eyebrow="Academic delivery" title="Announcements" description="Academic notices from your department and administration." actions={['admin','hod'].includes(user.role)&&<button className="primary" onClick={()=>setCreate(true)}><Plus size={16}/> New announcement</button>}/>
    <State query={query}>{query.data?.length?<div className="stack">{query.data.map(r=><article className="panel article" key={r.id}><h2>{r.title}</h2><small>{r.author} · {r.created_at.slice(0,10)}</small><p>{r.body}</p></article>)}</div>:<div className="panel"><Empty message="No announcements have been published."/></div>}</State>
    {create&&<Modal title="Publish announcement" close={()=>setCreate(false)}><Form fields={[{key:'title',label:'Title',max:160},{key:'body',label:'Message',type:'textarea'}]} button="Publish announcement" busy={save.isPending} onSubmit={data=>save.mutate({path:'/announcements',data},{onSuccess:()=>setCreate(false)})}/></Modal>}
  </>;
}
export function Notifications(){
  const query=useData('/notifications'),save=useSave();
  return <><Heading eyebrow="Workspace" title="Notifications" description="Timetable updates, approvals, and academic notices." actions={<button disabled={save.isPending||!(query.data??[]).some(r=>!r.read_at)} onClick={()=>save.mutate({path:'/notifications/read-all'})}>Mark all as read</button>}/>
    <State query={query}><section className="panel">{query.data?.length?query.data.map(r=><article className={'notice '+(!r.read_at?'unread':'')} key={r.id}>
      <span className="notice-icon"><Bell size={17}/></span><div><strong>{r.category}</strong><p>{r.message}</p><small>{r.created_at}</small></div>
      {!r.read_at&&<button disabled={save.isPending} onClick={()=>save.mutate({path:'/notifications/'+r.id+'/read'})}>Mark as read</button>}
    </article>):<Empty message="You’re caught up."/ >}</section></State>
  </>;
}
export function Performance({user}:{user:User}){
  const query=useData('/performance'),info=useData<RecordRow>('/model-info'),save=useSave();
  const manage=user.role!=='student';
  const people=useData('/catalog/users',manage);
  const [create,setCreate]=useState(false);
  const [detail,setDetail]=useState<RecordRow|null>(null);
  const records=query.data??[];
  const latest=[...new Map([...records].reverse().filter(r=>r.result).map(r=>[r.student_id,r])).values()];
  return <><Heading eyebrow="Student support" title="Academic performance" description="Review assessment records and model-based support indicators." actions={manage&&<button className="primary" onClick={()=>setCreate(true)}><Plus size={16}/> Add assessment</button>}/>
    <State query={info}>{info.data&&<div className="panel model-info"><strong>{info.data.name} · Model {info.data.version}</strong><Badge value={info.data.synthetic?'Synthetic demonstration':'Institutional dataset'}/><span>Holdout ROC-AUC {Number(info.data.metrics?.roc_auc).toFixed(2)}</span></div>}</State>
    <State query={query}><div className="metrics compact">{['low','moderate','high'].map(risk=><article className="panel metric" key={risk}><Badge value={risk+' risk'}/><strong>{latest.filter(r=>r.result?.risk===risk).length}</strong></article>)}</div>
      <Table data={records} columns={['student','attendance','internal_marks','assignment_score','previous_result',['risk','Support indicator',r=>r.result?<Badge value={r.result.risk+' risk'}/>:<small>Awaiting prediction</small>]]} actions={r=><>
        {r.result&&<button onClick={()=>setDetail(r)}>Factors</button>}{manage&&<button disabled={save.isPending} onClick={()=>save.mutate({path:'/performance/'+r.id+'/predict'})}>{r.result?'Refresh':'Predict'}</button>}
      </>}/>
    </State>
    {create&&<Modal title="Add assessment" close={()=>setCreate(false)}><Form fields={[{key:'student_id',label:'Student',options:opts(people.data?.filter(p=>p.role==='student'&&p.active),p=>p.name)},...['attendance','internal_marks','assignment_score','previous_result'].map(key=>({key,label:title(key)+' (%)',type:'number',min:0,max:100}))]} busy={save.isPending} onSubmit={data=>save.mutate({path:'/performance',data},{onSuccess:()=>setCreate(false)})}/></Modal>}
    {detail&&<Modal title={detail.student+' · Support insights'} close={()=>setDetail(null)}><div className="details"><Badge value={detail.result.risk+' risk'}/><p>Estimated probability of needing support <strong>{Math.round(detail.result.probability*100)}%</strong></p>
      {detail.result.synthetic_model&&<p>Synthetic demonstration model. Use these values for demonstration only.</p>}
      <h3>Contributing indicators</h3>{detail.result.factors.length?detail.result.factors.map((f:RecordRow)=><p key={f.feature}>{title(f.feature)} · {Math.round(f.estimated_decrease*100)} percentage points in the model’s baseline comparison</p>):<p>No strong factor was identified by the baseline comparison.</p>}
      <h3>Suggested academic support</h3><p>{detail.result.risk==='high'?'Discuss attendance, assessments, and available tutoring with the student.':detail.result.risk==='moderate'?'Review the next assessment and check for areas where the student needs help.':'Continue routine assessment and feedback.'}</p>
    </div></Modal>}
  </>;
}
export function Audit(){
  const query=useData('/audit');
  return <><Heading eyebrow="Administration" title="Audit log" description="Review recorded changes to academic data and workflows."/><State query={query}><Table data={query.data??[]} columns={['created_at','actor','action','entity_id']}/></State></>;
}
export function Profile({user}:{user:User}){
  const save=useSave();
  return <><Heading eyebrow="Workspace" title="My profile" description={user.email}/><div className="panel article narrow"><h2>Personal details</h2><Form fields={[{key:'name',label:'Display name',max:120}]} initial={user} busy={save.isPending} onSubmit={data=>save.mutate({path:'/auth/me',method:'patch',data})}/></div></>;
}
export function Settings(){
  const query=useData<RecordRow>('/settings');
  return <><Heading eyebrow="Workspace" title="Settings" description="Review notification delivery and session settings."/><State query={query}><div className="panel article narrow"><h2>Workspace services</h2><dl><dt>Email delivery</dt><dd>{query.data?.email??'—'}</dd><dt>Session duration</dt><dd>{query.data?.token_hours??'—'} hours</dd></dl></div></State></>;
}

export function Curriculum(){
  const query=useData('/curriculum');
  return <><Heading eyebrow="Academic delivery" title="Subjects" description="View weekly theory and practical requirements and check which topics have been approved."/>
    <State query={query}>{query.data?.length?<div className="overview-grid">{query.data.map(r=><article className="panel article" key={r.id}>
      <small>{r.code} · Semester {r.semester} / {r.section}</small><h2>{r.name}</h2>
      <p>{r.theory} theory · {r.practical} practical periods per week · {r.handling_department}</p>
      {r.topics.length?<div className="stack">{r.topics.map((topic:RecordRow)=><div className="summary-row" key={topic.id}><span>{topic.topic}</span><Badge value={topic.completed?'approved':'pending'}/></div>)}</div>:<Empty message="No syllabus topics have been configured."/>}
    </article>)}</div>:<div className="panel"><Empty message="There are no subjects in your assigned scope."/></div>}</State>
  </>;
}
