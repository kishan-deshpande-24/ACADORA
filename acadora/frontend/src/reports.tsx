import {useState} from 'react';
import {Download,Printer} from 'lucide-react';
import {download,useData,type RecordRow,type User} from './api';
import {Heading,State,Table,opts} from './ui';

export function Reports({user}:{user:User}){
  const [filters,setFilters]=useState<Record<string,string>>({});
  const qs=new URLSearchParams(Object.entries(filters).filter(([,value])=>value));
  const query=useData<RecordRow>('/reports?'+qs);
  const departments=useData('/catalog/departments');
  const sections=useData('/catalog/sections');
  const years=useData('/catalog/academic_years');
  const users=useData('/catalog/users',['admin','hod'].includes(user.role));
  const select=(key:string,label:string,options:{value:string|number;label:string}[])=><select aria-label={label} value={filters[key]??''} onChange={e=>setFilters({...filters,[key]:e.target.value})}><option value="">{label}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  return <>
    <Heading eyebrow="Academic operations" title="Reports" description="Review room utilization, academic activity, leave, and section enrollment." actions={<>
      <button disabled={!query.data} onClick={()=>download('/reports?'+qs+'&format=xlsx','acadora-academic-report.xlsx')}><Download size={16}/> Excel</button>
      <button disabled={!query.data} onClick={()=>window.print()}><Printer size={16}/> Print / PDF</button>
    </>}/>
    <div className="panel schedule-tools"><div className="filterbar">
      {select('department','All departments',opts(departments.data,d=>d.code))}
      {select('year','All academic years',opts(years.data,r=>r.name))}
      {select('semester','All semesters',Array.from({length:12},(_,i)=>({label:'Semester '+(i+1),value:i+1})))}
      {select('section','All sections',opts(sections.data,r=>r.semester+r.name+' · '+(departments.data?.find(d=>d.id===r.department_id)?.code??'')))}
      {users.data&&select('faculty','All faculty',opts(users.data.filter(r=>r.role==='faculty'),r=>r.name))}
      <label>From <input aria-label="Activity and leave from date" type="date" value={filters.from??''} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
      <label>To <input aria-label="Activity and leave to date" type="date" min={filters.from} value={filters.to??''} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
      <button onClick={()=>setFilters({})}>Clear filters</button>
    </div></div>
    <State query={query}>
      <div className="overview-grid">
        <section><h2 className="section-title">Room utilization · weekly</h2><Table data={query.data?.rooms??[]} columns={['room','kind','booked','available',['utilization','Utilization',r=>r.available?Math.round(r.booked/r.available*100)+'%':'—']]}/></section>
        <section><h2 className="section-title">Student enrollment</h2><Table data={query.data?.students??[]} columns={['department','semester','section','students']}/></section>
        <section><h2 className="section-title">Work Done reviews</h2><Table data={query.data?.activity??[]} columns={['status','total']}/></section>
        <section><h2 className="section-title">Faculty leave · scheduled faculty</h2><Table data={query.data?.leaves??[]} columns={['status','total']}/></section>
      </div>
    </State>
  </>;
}
