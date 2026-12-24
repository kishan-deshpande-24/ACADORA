import Excel from 'exceljs';
import {fileURLToPath} from 'node:url';

const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const palette=['DCEAFF','DCF5E8','FFF0CB','EDE4FF','FCE2EA','D9F2F5','FFE7D6','E4EDCC'];
export const college='Dr. ACS College of Engineering';
export type Period={id:number;day:number;start_time:string;end_time:string;is_break:number|boolean};
export type Entry={id:number;period_id:number;day:number;code:string;subject:string;section:string;semester:number;department:string;department_name:string;academic_year:string;class_teachers:string|null;faculty:string;room:string;kind:string;change?:{cancelled:boolean;substitute?:string}};
export function makeSheet(entries:Entry[],periods:Period[],version:number,status:string,day?:number,date?:string,search?:string){
  const needle=search?.trim().toLowerCase();
  const data=needle?entries.filter(e=>[e.code,e.subject,e.faculty,e.room,e.section,e.department,e.change?.substitute].some(v=>v?.toLowerCase().includes(needle))):entries;
  const times=(p:Period)=>p.start_time.slice(0,5)+' – '+p.end_time.slice(0,5);
  const active=periods.filter(p=>!day||p.day===day);
  const columns=[...new Set(active.map(times))].sort();
  const byPeriod=new Map<number,Entry[]>();
  for(const e of data){
    const group=byPeriod.get(e.period_id)??[];
    group.push(e);
    byPeriod.set(e.period_id,group);
  }
  const labels=(values:(string|null)[])=>[...new Set(values.filter(Boolean))].join(', ');
  const details=[
    ['Academic year',labels(data.map(e=>e.academic_year))],
    ['Class / section',labels(data.map(e=>e.department+' · Sem '+e.semester+' '+e.section))],
    ['Class teacher',labels(data.map(e=>e.class_teachers))],
    ['Rooms / labs',labels(data.map(e=>e.room))],
  ].filter(([,value])=>value);
  const color=(code:string)=>palette[Array.from(code).reduce((hash,c)=>(hash*31+c.charCodeAt(0))>>>0,0)%palette.length];
  const faculty=(e:Entry)=>e.change?.cancelled?'Class cancelled':e.change?.substitute??(e.change?'Substitute pending':e.faculty);
  const subjects=new Map<string,{code:string;name:string;faculty:Set<string>;type:Set<string>;color:string}>();
  for(const e of data){
    if(!subjects.has(e.code))subjects.set(e.code,{code:e.code,name:e.subject,faculty:new Set(),type:new Set(),color:color(e.code)});
    const subject=subjects.get(e.code)!;
    subject.faculty.add(e.change?.substitute??e.faculty);
    subject.type.add(e.kind==='lab'?'Lab':'Theory');
  }
  return {
    college,title:date?'Daily timetable · '+date:'Weekly timetable',department:labels(data.map(e=>e.department_name)),version,status,details,columns,count:data.length,
    days:[...new Set(active.map(p=>p.day))].sort((a,b)=>a-b).map(d=>({
      name:weekdays[d-1],
      cells:columns.map(time=>{
        const period=active.find(p=>p.day===d&&times(p)===time);
        if(!period)return {state:'unavailable',sessions:[]};
        if(period.is_break)return {state:'break',sessions:[]};
        const sessions=(byPeriod.get(period.id)??[]).map(e=>({...e,color:color(e.code),displayFaculty:faculty(e)}));
        return {state:sessions.length?'class':'free',sessions};
      }),
    })),
    subjects:[...subjects.values()].sort((a,b)=>a.code.localeCompare(b.code)).map(s=>({...s,faculty:[...s.faculty].join(', '),type:[...s.type].join(' / ')})),
    entries:data,
  };
}

export async function timetableWorkbook(model:ReturnType<typeof makeSheet>){
  const book=new Excel.Workbook();
  const sheet=book.addWorksheet('Timetable',{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});
  const width=Math.max(4,model.columns.length+1);
  sheet.columns=Array.from({length:width},(_,i)=>({width:i===0?18:22}));
  const fill=(cell:Excel.Cell,color:string)=>{cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+color}};};
  const band=(row:number,text:string,start=1)=>{
    if(start<width)sheet.mergeCells(row,start,row,width);
    sheet.getCell(row,start).value=text;
  };
  const logo=book.addImage({filename:fileURLToPath(new URL('../../frontend/public/college-logo.jpeg',import.meta.url)),extension:'jpeg'});
  sheet.addImage(logo,{tl:{col:0.2,row:0.15},ext:{width:66,height:66}});
  band(1,model.college,2);sheet.getRow(1).font={bold:true,size:19};sheet.getRow(1).height=24;
  band(2,model.department||'Academic workspace',2);
  band(3,model.title+' · Version '+model.version+' ('+model.status+')',2);
  let row=5;
  for(const [label,value] of model.details)band(row++,label+' · '+value);
  const header=sheet.getRow(row++);
  header.values=['Day / Time',...model.columns];header.height=24;
  header.eachCell(c=>{fill(c,'172B4D');c.font={bold:true,color:{argb:'FFFFFFFF'}};});
  for(const day of model.days){
    const line=sheet.getRow(row++);
    line.getCell(1).value=day.name;fill(line.getCell(1),'EAF1F8');
    line.height=Math.min(390,Math.max(30,...day.cells.map(c=>c.sessions.length*60)));
    day.cells.forEach((cell,i)=>{
      const target=line.getCell(i+2);
      target.value=cell.sessions.length?cell.sessions.map(s=>s.code+(s.kind==='lab'?' · LAB':'')+'\n'+s.displayFaculty+'\n'+s.department+' '+s.semester+s.section+' · '+s.room).join('\n\n'):cell.state==='break'?'BREAK':cell.state==='free'?(i%2===0?'Placement Mentoring':'Library'):'—';
      fill(target,cell.state==='break'?'FADDAA':cell.sessions.length===1?cell.sessions[0].color:cell.sessions.length?'DFEAF4':'F7F9FC');
    });
    line.eachCell(c=>{c.alignment={wrapText:true,vertical:'middle',horizontal:'center'};c.border={bottom:{style:'thin',color:{argb:'FFCCD7E3'}},right:{style:'thin',color:{argb:'FFCCD7E3'}}};});
  }
  row++;
  band(row++,'Subject & faculty key');
  const key=sheet.getRow(row++);
  key.values=['Code','Subject','Faculty','Type'];key.eachCell(c=>{fill(c,'172B4D');c.font={bold:true,color:{argb:'FFFFFFFF'}};});
  for(const subject of model.subjects){
    const line=sheet.getRow(row++);
    line.values=[subject.code,subject.name,subject.faculty,subject.type];line.height=34;
    fill(line.getCell(1),subject.color);line.alignment={wrapText:true,vertical:'middle'};
  }
  const records=book.addWorksheet('Period data');
  records.columns=['department','section','day','start_time','end_time','code','subject','faculty','room','kind'].map(k=>({header:k.replaceAll('_',' '),key:k,width:22}));
  records.addRows(model.entries);records.getRow(1).font={bold:true};
  return book;
}
