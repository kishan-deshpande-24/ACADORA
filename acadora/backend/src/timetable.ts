import {Router} from 'express';
import {z} from 'zod';
import {makeSheet,timetableWorkbook,type Entry,type Period} from './timetable-sheet.js';
import {allow,scope} from './auth.js';
import {config,HttpError,rows,write,transaction,type DB} from './db.js';
import {audience,notify} from './notifications.js';

export const id=z.coerce.number().int().positive();
export const timetable=Router();
export const timetableSelect=`SELECT e.*,p.day,p.start_time,p.end_time,sub.name subject,sub.code,sub.id subject_id,
  u.name faculty,r.name room,s.name section,s.semester,s.year_id,s.department_id,d.code department
  FROM entries e JOIN periods p ON p.id=e.period_id JOIN requirements q ON q.id=e.requirement_id
  JOIN subjects sub ON sub.id=q.subject_id JOIN users u ON u.id=e.faculty_id JOIN rooms r ON r.id=e.room_id
  JOIN sections s ON s.id=e.section_id JOIN departments d ON d.id=s.department_id`;
export async function service(base:string,path:string,body?:unknown) {
  let response:globalThis.Response;
  try {
    response=await fetch(base+path,{signal:AbortSignal.timeout(20000),...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  } catch {throw new HttpError(503,'The connected Python service is unavailable. Check that it is running.');}
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw new HttpError(response.status,typeof data.detail==='string'?data.detail:'The connected service rejected this request.');
  return data;
}
async function solve(db:DB, fixed?:any[]) {
  const requirements=await rows(`SELECT q.*,s.size FROM requirements q JOIN sections s ON s.id=q.section_id
    JOIN departments d ON d.id=s.department_id WHERE d.active`,[],db);
  const eligible=await rows(`SELECT x.subject_id,x.faculty_id,u.workload_limit FROM eligibility x
    JOIN users u ON u.id=x.faculty_id JOIN subjects sub ON sub.id=x.subject_id
    WHERE u.active AND u.role='faculty' AND u.department_id=sub.handling_id AND u.specialization=sub.specialization`,[],db);
  const availability=await rows('SELECT * FROM availability',[],db);
  return service(config.TIMETABLE_ENGINE_URL,'/solve',{
    requirements:requirements.map(r=>({...r,faculty:eligible.filter(x=>x.subject_id===r.subject_id).map(x=>x.faculty_id)})),
    rooms:await rows('SELECT * FROM rooms',[],db),
    room_blocked:(await rows('SELECT room_id,period_id FROM room_availability WHERE NOT available',[],db)).map(a=>[a.room_id,a.period_id]),
    periods:(await rows('SELECT * FROM periods',[],db)).map(p=>({...p,is_break:!!p.is_break})),
    limits:Object.fromEntries(eligible.map(x=>[x.faculty_id,x.workload_limit])),
    blocked:availability.filter(a=>!a.available).map(a=>[a.faculty_id,a.period_id]),
    preferred:availability.filter(a=>a.preferred&&a.available).map(a=>[a.faculty_id,a.period_id]),
    fixed,
  });
}
const fields='requirement_id,section_id,faculty_id,period_id,room_id,kind';
timetable.get('/versions',async(req,res)=>{
  res.json(await rows("SELECT * FROM generations WHERE (? OR status IN ('published','archived')) ORDER BY id DESC",[req.user.role==='admin']));
});
timetable.post('/generate',async(req,res)=>{
  allow(req.user,'admin');
  const generated=await transaction(async db=>{
    await write("UPDATE generations SET status='archived' WHERE status='draft'",[],db);
    const result=await solve(db);
    const generation=await write('INSERT INTO generations () VALUES ()',[],db);
    for(const e of result.entries) await write('INSERT INTO entries(generation_id,'+fields+') VALUES(?,?,?,?,?,?,?)',[generation.insertId,e.requirement_id,e.section_id,e.faculty_id,e.period_id,e.room_id,e.kind],db);
    await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,'timetable generated',generation.insertId],db);
    return {id:generation.insertId,status:result.status,count:result.entries.length};
  });
  res.status(201).json(generated);
});
timetable.patch('/entry/:id',async(req,res)=>{
  allow(req.user,'admin');
  const entryId=id.parse(req.params.id);
  const edit=z.object({faculty_id:id,period_id:id,room_id:id}).parse(req.body);
  await transaction(async db=>{
    const [entry]=await rows('SELECT generation_id FROM entries WHERE id=?',[entryId],db);
    if(!entry) throw new HttpError(404,'Period unavailable.');
    const [generation]=await rows('SELECT status FROM generations WHERE id=? FOR UPDATE',[entry.generation_id],db);
    if(generation.status!=='draft') throw new HttpError(409,'Only draft versions can be edited.');
    const entries=await rows('SELECT id,'+fields+' FROM entries WHERE generation_id=?',[entry.generation_id],db);
    await solve(db,entries.map(e=>e.id===entryId?{...e,...edit}:e));
    await write('UPDATE entries SET faculty_id=?,period_id=?,room_id=? WHERE id=?',[edit.faculty_id,edit.period_id,edit.room_id,entryId],db);
  });
  res.json({id:entryId});
});
timetable.post('/versions/:id/:decision',async(req,res)=>{
  allow(req.user,'admin','hod');
  const version=id.parse(req.params.id);
  const decision=z.enum(['review','publish','return']).parse(req.params.decision);
  const required={review:'draft',publish:'review',return:'review'}[decision];
  const status={review:'review',publish:'published',return:'draft'}[decision];
  const recipients=await transaction(async db=>{
    await rows('SELECT id FROM generations ORDER BY id FOR UPDATE',[],db);
    const [record]=await rows('SELECT status FROM generations WHERE id=?',[version],db);
    if(record?.status!==required) throw new HttpError(409,'The timetable version is unavailable or has already changed.');
    if(decision==='review' && req.user.role!=='admin') throw new HttpError(403,'Only admin can submit for review.');
    if(decision==='publish'){
      if(req.user.role!=='hod') throw new HttpError(403,'Only HOD can approve and publish the timetable.');
      await solve(db,await rows('SELECT '+fields+' FROM entries WHERE generation_id=?',[version],db));
      await write("UPDATE generations SET status='archived' WHERE status='published'",[],db);
    }
    if(decision==='return' && req.user.role!=='admin') throw new HttpError(403,'Only admin can return to draft.');
    await write('UPDATE generations SET status=? WHERE id=?',[status,version],db);
    await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,'timetable '+decision,version],db);
    if(decision!=='publish') return [];
    return rows('SELECT DISTINCT section_id,faculty_id FROM entries WHERE generation_id=?',[version],db);
  });
  if(recipients.length){
    const sections=[...new Set(recipients.map(r=>Number(r.section_id)))];
    const people=(await Promise.all(sections.map(s=>audience(s)))).flat();
    await notify([...people,...recipients.map(r=>r.faculty_id)],'Timetable','publish:'+version,'Timetable version '+version+' is approved and published.');
  }
  res.json({id:version,status});
});
timetable.get('/',async(req,res)=>{
  const q=z.object({version:id.optional(),section:id.optional(),department:id.optional(),room:id.optional(),faculty:id.optional(),day:id.max(7).optional(),year:id.optional(),semester:id.max(12).optional(),date:z.iso.date().optional(),layout:z.literal('sheet').optional(),search:z.string().max(120).optional(),export:z.literal('xlsx').optional()}).parse(req.query);
  const u=req.user;
  const [filter,args]=scope(u);
  const version=q.version??(await rows("SELECT id FROM generations WHERE status='published' ORDER BY id DESC LIMIT 1"))[0]?.id;
  if(!version){res.json(q.layout?null:[]);return;}
  const [record]=await rows('SELECT status FROM generations WHERE id=?',[version]);
  if(!record||(u.role!=='admin'&&!['published','archived'].includes(record.status))) throw new HttpError(404,'Timetable unavailable.');
  const predicates=[q.date&&u.role==='faculty'?'(e.faculty_id=? OR EXISTS(SELECT 1 FROM affected a WHERE a.entry_id=e.id AND a.class_date=? AND a.substitute_id=? AND NOT a.cancelled))':filter,'e.generation_id=?'];
  const values=[...(q.date&&u.role==='faculty'?[u.id,q.date,u.id]:args),version];
  for(const [key,column] of [['section','s.id'],['department','s.department_id'],['room','r.id'],['faculty','u.id'],['day','p.day'],['year','s.year_id'],['semester','s.semester']] as const){
    if(q[key]){predicates.push(column+'=?');values.push(q[key]);}
  }
  if(q.date){
    predicates.push('p.day=?');
    values.push(new Date(q.date+'T00:00:00Z').getUTCDay()||7);
  }
  const data=await rows(timetableSelect+' WHERE '+predicates.join(' AND ')+' ORDER BY p.day,p.start_time,d.code,s.name',values);
  if(q.date&&data.length){
    const changes=await rows('SELECT a.*,u.name substitute FROM affected a LEFT JOIN users u ON u.id=a.substitute_id WHERE class_date=?',[q.date]);
    const byId=new Map(changes.map(c=>[c.entry_id,c]));
    for(const entry of data) Object.assign(entry,{change:byId.get(entry.id)??null});
    for(const entry of data) if(entry.change) delete entry.change.leave_id;
  }
  if(q.layout||q.export){
    const metadata=await rows(`SELECT s.id,d.name department_name,y.name academic_year,
      (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ') FROM users u WHERE u.section_id=s.id AND u.role='teacher' AND u.active) class_teachers
      FROM sections s JOIN departments d ON d.id=s.department_id JOIN academic_years y ON y.id=s.year_id`);
    const bySection=new Map(metadata.map(({id,...context})=>[id,context]));
    const entries=data.map(e=>({...e,...bySection.get(e.section_id)})) as Entry[];
    const periods=await rows<Period>('SELECT * FROM periods ORDER BY day,start_time');
    const day=q.date?(new Date(q.date+'T00:00:00Z').getUTCDay()||7):q.day;
    const model=makeSheet(entries,periods,version,record.status,day,q.date,q.search);
    if(!q.export){res.json(model);return;}
    const workbook=await timetableWorkbook(model);
    res.attachment('acadora-timetable.xlsx');
    await workbook.xlsx.write(res);
    res.end();return;
  }
  res.json(data);
});
export const dashboard=Router();
dashboard.get('/workloads',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','faculty','coordinator');
  const version=req.query.version?id.parse(req.query.version):null;
  res.json(await rows(`SELECT u.id,u.name,u.specialization,u.workload_limit,d.code department,
    COUNT(e.id) total,COALESCE(SUM(e.kind='theory'),0) theory,COALESCE(SUM(e.kind='lab'),0) practical,
    u.workload_limit-COUNT(e.id) remaining,GROUP_CONCAT(DISTINCT sub.code ORDER BY sub.code SEPARATOR ', ') subjects,
    GROUP_CONCAT(DISTINCT CONCAT(s.semester,s.name) ORDER BY s.semester,s.name SEPARATOR ', ') sections
    FROM users u JOIN departments d ON d.id=u.department_id
    LEFT JOIN entries e ON e.faculty_id=u.id AND e.generation_id=(SELECT id FROM generations WHERE (? IS NULL AND status='published') OR (id=? AND status IN ('published','archived')) ORDER BY id DESC LIMIT 1)
    LEFT JOIN requirements q ON q.id=e.requirement_id LEFT JOIN subjects sub ON sub.id=q.subject_id LEFT JOIN sections s ON s.id=e.section_id
    WHERE u.role='faculty' AND u.active AND (? OR (? AND u.department_id=?) OR u.id=?)
    GROUP BY u.id,u.name,u.specialization,u.workload_limit,d.code ORDER BY total DESC,u.name`,[version,version,u.role==='admin',['hod','coordinator'].includes(u.role),u.department_id,u.id]));
});
dashboard.get('/overview',async(req,res)=>{
  const u=req.user;
  const [filter,args]=scope(u);
  const sessions=await rows(timetableSelect+" JOIN generations g ON g.id=e.generation_id WHERE g.status='published' AND "+filter+' ORDER BY p.day,p.start_time',args);
  const sectionFilter=u.role==='faculty'?['EXISTS(SELECT 1 FROM entries e JOIN generations g ON g.id=e.generation_id WHERE g.status=\'published\' AND e.section_id=s.id AND e.faculty_id=?)',[u.id]] as const:scope(u);
  const [counts]=await rows(`SELECT COUNT(DISTINCT CASE WHEN u.role='student' AND u.active THEN u.id END) students,COUNT(DISTINCT s.id) sections,
    COUNT(DISTINCT s.department_id) departments FROM sections s LEFT JOIN users u ON u.section_id=s.id WHERE `+sectionFilter[0],[...sectionFilter[1]]);
  const [unread]=await rows('SELECT COUNT(*) total FROM notifications WHERE user_id=? AND read_at IS NULL',[u.id]);
  const departments=await rows(`SELECT d.code,d.name,COUNT(u.id) faculty FROM departments d LEFT JOIN users u ON u.department_id=d.id AND u.role='faculty' AND u.active
    WHERE d.active AND (? OR d.id=?) GROUP BY d.id,d.code,d.name ORDER BY d.code`,[u.role==='admin',u.department_id]);
  res.json({stats:{...counts,periods:sessions.length,subjects:new Set(sessions.map(s=>s.subject_id)).size,unread:unread.total},departments,sessions:sessions.slice(0,6),distribution:[1,2,3,4,5,6,7].map(day=>({day,theory:sessions.filter(s=>s.day===day&&s.kind==='theory').length,lab:sessions.filter(s=>s.day===day&&s.kind==='lab').length}))});
});
