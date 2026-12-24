import type {RecordRow} from './api';
import {Empty} from './ui';

type Session=RecordRow&{id:number;code:string;subject:string;color:string;displayFaculty:string};
export type Sheet={
  college:string;title:string;department:string;version:number;status:string;details:[string,string][];columns:string[];count:number;
  days:{name:string;cells:{state:string;sessions:Session[]}[]}[];
  subjects:{code:string;name:string;faculty:string;type:string;color:string}[];
};
export function TimetableSheet({sheet,edit}:{sheet:Sheet|null|undefined;edit?:(row:Session)=>void}){
  if(!sheet?.columns.length)return <div className="panel"><Empty message="No timetable is available for this view."/></div>;
  return <section className="panel timetable-sheet">
    <header className="sheet-masthead">
      <img src="/college-logo.jpeg" alt="Dr. ACS College of Engineering crest"/>
      <div><h2>{sheet.college}</h2>{sheet.department&&<p>{sheet.department}</p>}<h3>{sheet.title}</h3></div>
      <span className="sheet-version">Version {sheet.version} · {sheet.status}</span>
    </header>
    <dl className="sheet-details">{sheet.details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!sheet.count&&<p className="sheet-empty">No scheduled classes match this view.</p>}
    <div className="sheet-scroll"><table className="period-grid" aria-label={sheet.title}>
      <thead><tr><th scope="col">Day / Time</th>{sheet.columns.map(time=><th key={time} scope="col">{time}</th>)}</tr></thead>
      <tbody>{sheet.days.map(day=><tr key={day.name}><th scope="row">{day.name}</th>{day.cells.map((cell,i)=><td key={sheet.columns[i]} className={'sheet-cell '+cell.state}>
        {cell.state==='break'?<span>Break</span>:cell.sessions.length?cell.sessions.map(s=><div className="sheet-session" key={s.id} style={{backgroundColor:'#'+s.color}}>
          <strong>{s.code}{s.kind==='lab'&&<span className="sheet-lab">Lab</span>}</strong>
          <span>{s.displayFaculty}</span><span>{s.department} {s.semester}{s.section} · {s.room}</span>
          {edit&&<button onClick={()=>edit(s)}>Edit period</button>}
        </div>):cell.state==='free'?<span style={{color:'#9aa7bd',fontSize:'.75rem'}}>{i%2===0?'Placement Mentoring':'Library'}</span>:<span aria-label={cell.state==='free'?'Free period':'No period'}>—</span>}
      </td>)}</tr>)}</tbody>
    </table></div>
    {sheet.subjects.length>0&&<div className="sheet-key sheet-scroll"><h3>Subject &amp; faculty key</h3><table aria-label="Subject and faculty key"><thead><tr>{['Code','Subject','Faculty','Type'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{sheet.subjects.map(s=><tr key={s.code}><th scope="row" style={{backgroundColor:'#'+s.color}}>{s.code}</th><td>{s.name}</td><td>{s.faculty}</td><td>{s.type}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}
