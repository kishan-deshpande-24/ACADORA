import {Router} from 'express';
import multer from 'multer';
import {z} from 'zod';
import {allow,scope,type User} from './auth.js';
import {HttpError,rows,write,transaction,config,pool,type DB} from './db.js';
import {audience,notify} from './notifications.js';
import {id,timetableSelect,service} from './timetable.js';

export const academic=Router();
const date=z.iso.date();
const remarks=z.string().trim().max(500).default('');
const decision=z.object({approve:z.boolean(),remarks});
const upload=multer({limits:{fileSize:2*1024*1024,files:1,fields:8}});
async function audit(u:User,action:string,entity:number,db:DB) {
  await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[u.id,action,entity],db);
}
academic.get('/leaves',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','faculty');
  res.json(await rows(`SELECT l.id,l.faculty_id,l.type,l.reason,l.status,l.remarks,l.start_date,l.end_date,l.attachment IS NOT NULL has_attachment,u.name faculty
    FROM leaves l JOIN users u ON u.id=l.faculty_id WHERE (? OR (? AND u.department_id=?) OR l.faculty_id=?)
    ORDER BY l.id DESC`,[u.role==='admin',['hod','coordinator'].includes(u.role),u.department_id,u.id]));
});
academic.get('/leaves/:id/attachment',async(req,res)=>{
  allow(req.user,'admin','hod','faculty');
  const [r]=await rows('SELECT l.attachment FROM leaves l JOIN users u ON u.id=l.faculty_id WHERE l.id=? AND (? OR (? AND u.department_id=?) OR u.id=?)',[id.parse(req.params.id),req.user.role==='admin',req.user.role==='hod',req.user.department_id,req.user.id]);
  if(!r?.attachment) throw new HttpError(404,'Attachment unavailable.');
  res.attachment('supporting-document.pdf').type('application/pdf').send(r.attachment);
});
academic.post('/leaves',upload.single('attachment'),async(req,res)=>{
  allow(req.user,'faculty');
  const b=z.object({start_date:date,end_date:date,type:z.enum(['Personal','Medical','Official']),reason:z.string().trim().min(4).max(1000)}).parse(req.body);
  const days=(Date.parse(b.end_date)-Date.parse(b.start_date))/86400000;
  if(days<0||days>30) throw new HttpError(422,'Choose a leave range of up to 31 days.');
  if(req.file&&(req.file.mimetype!=='application/pdf'||req.file.buffer.subarray(0,5).toString()!=='%PDF-')) throw new HttpError(422,'Supporting documents must be PDF files.');
  const leave=await transaction(async db=>{
    await rows('SELECT id FROM users WHERE id=? FOR UPDATE',[req.user.id],db);
    if((await rows("SELECT id FROM leaves WHERE faculty_id=? AND status IN ('pending','approved') AND start_date<=? AND end_date>=?",[req.user.id,b.end_date,b.start_date],db)).length) throw new HttpError(409,'This overlaps another leave request.');
    return write('INSERT INTO leaves(faculty_id,start_date,end_date,type,reason,attachment,status) VALUES(?,?,?,?,?,?,\'approved\')',[req.user.id,b.start_date,b.end_date,b.type,b.reason,req.file?.buffer??null],db);
  });
  await notify([req.user.id],'Leave','leave-request:'+leave.insertId,'Your leave for '+b.start_date+' through '+b.end_date+' is approved.');
  res.status(201).json({id:leave.insertId});
});
academic.post('/leaves/:id/cancel',async(req,res)=>{
  allow(req.user,'faculty');
  const result=await write("UPDATE leaves SET status='cancelled' WHERE id=? AND faculty_id=? AND status='pending'",[id.parse(req.params.id),req.user.id]);
  if(!result.affectedRows) throw new HttpError(409,'Only your pending requests may be cancelled.');
  res.json({status:'cancelled'});
});
academic.post('/leaves/:id/decision',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher','faculty','cr','student');
  const leaveId=id.parse(req.params.id);
  const [record]=await rows('SELECT l.*,u.department_id,u.name FROM leaves l JOIN users u ON u.id=l.faculty_id WHERE l.id=?',[leaveId]);
  if(!record) throw new HttpError(404,'Leave request unavailable.');
  res.json({status:record.status});
});
const affectedSelect=`SELECT a.*,e.faculty_id,e.section_id,e.period_id,e.generation_id,p.start_time,
  sub.name subject,sub.id subject_id,s.department_id,s.name section,absent.name absent,room.name room,cover.name substitute
  FROM affected a JOIN entries e ON e.id=a.entry_id JOIN sections s ON s.id=e.section_id
  JOIN periods p ON p.id=e.period_id JOIN requirements q ON q.id=e.requirement_id
  JOIN subjects sub ON sub.id=q.subject_id JOIN users absent ON absent.id=e.faculty_id JOIN rooms room ON room.id=e.room_id LEFT JOIN users cover ON cover.id=a.substitute_id`;
async function eligible(record:any,db:DB) {
  return rows(`SELECT u.id,u.name,u.workload_limit FROM eligibility x JOIN users u ON u.id=x.faculty_id
    JOIN subjects sub ON sub.id=x.subject_id WHERE x.subject_id=? AND u.active AND u.role='faculty'
    AND u.department_id=sub.handling_id AND u.specialization=sub.specialization AND u.id<>?
    AND NOT EXISTS(SELECT 1 FROM availability av WHERE av.faculty_id=u.id AND av.period_id=? AND NOT av.available)
    AND NOT EXISTS(SELECT 1 FROM leaves l WHERE l.faculty_id=u.id AND l.status='approved' AND ? BETWEEN l.start_date AND l.end_date)
    AND NOT EXISTS(SELECT 1 FROM entries e WHERE e.generation_id=? AND e.faculty_id=u.id AND e.period_id=?)
    AND NOT EXISTS(SELECT 1 FROM affected a JOIN entries e ON e.id=a.entry_id WHERE a.substitute_id=u.id AND a.class_date=? AND e.period_id=? AND a.id<>? AND NOT a.cancelled)
    AND u.workload_limit>(SELECT COUNT(*) FROM entries e WHERE e.generation_id=? AND e.faculty_id=u.id)
      +(SELECT COUNT(*) FROM affected a JOIN entries e ON e.id=a.entry_id WHERE a.substitute_id=u.id AND e.generation_id=? AND YEARWEEK(a.class_date,3)=YEARWEEK(?,3) AND a.id<>? AND NOT a.cancelled)
    ORDER BY u.name`,[record.subject_id,record.faculty_id,record.period_id,record.class_date,record.generation_id,record.period_id,record.class_date,record.period_id,record.id,record.generation_id,record.generation_id,record.class_date,record.id],db);
}
academic.get('/substitutes',async(req,res)=>{
  allow(req.user,'admin','hod','coordinator','faculty','teacher','cr','student');
  const [filter,args]=scope(req.user);
  const records=await rows(affectedSelect+' WHERE '+(req.user.role==='faculty'?'(e.faculty_id=? OR a.substitute_id=?)':filter)+' ORDER BY a.class_date DESC,a.id DESC LIMIT 200',req.user.role==='faculty'?[req.user.id,req.user.id]:args);
  res.json(await Promise.all(records.map(async r=>{
    const {leave_id,...visible}=r;
    return {...visible,eligible:['admin','hod','coordinator'].includes(req.user.role)?await eligible(r,pool):undefined};
  })));
});
academic.patch('/substitutes/:id',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher','faculty','cr','student');
  const recordId=id.parse(req.params.id);
  const b=z.object({substitute_id:id.nullable(),cancelled:z.boolean()}).parse(req.body);
  if(b.cancelled&&b.substitute_id) throw new HttpError(422,'Remove the substitute before cancelling the class.');
  const [filter,args]=scope(u);
  const result=await transaction(async db=>{
    await rows('SELECT id FROM users WHERE id=? FOR UPDATE',[b.substitute_id],db);
    const [record]=await rows(affectedSelect+' WHERE a.id=? AND '+filter+' FOR UPDATE',[recordId,...args],db);
    if(!record) throw new HttpError(404,'Affected period unavailable.');
    if(b.substitute_id&&!(await eligible(record,db)).some(person=>person.id===b.substitute_id)) throw new HttpError(422,'That faculty member is no longer eligible or available.');
    if(record.substitute_id===b.substitute_id&&!!record.cancelled===b.cancelled) return null;
    await write('UPDATE affected SET substitute_id=?,cancelled=? WHERE id=?',[b.substitute_id,b.cancelled,recordId],db);
    const revision=await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[u.id,'substitution updated',recordId],db);
    const [person]=b.substitute_id?await rows('SELECT name FROM users WHERE id=?',[b.substitute_id],db):[];
    return {record,revision:revision.insertId,name:person?.name};
  });
  if(result){
    const {record}=result;
    const recipients=[...await audience(record.section_id),record.faculty_id,...[record.substitute_id,b.substitute_id].filter(Boolean)];
    await notify(recipients,'Substitution','substitute:'+result.revision,`${record.class_date} ${record.start_time.slice(0,5)} · ${record.subject} · Section ${record.section} · ${record.room}. Absent: ${record.absent}. ${b.cancelled?'Class cancelled':result.name?'Substitute: '+result.name:'Substitute pending'}.`);
  }
  res.json({id:recordId});
});
const activitySelect=`SELECT a.*,sub.name subject,sub.code,s.name section,sy.topic,p.start_time,u.name faculty,r.latitude room_lat,r.longitude room_lng
  FROM activities a JOIN entries e ON e.id=a.entry_id JOIN sections s ON s.id=e.section_id
  JOIN periods p ON p.id=e.period_id JOIN syllabus sy ON sy.id=a.unit_id JOIN subjects sub ON sub.id=sy.subject_id JOIN users u ON u.id=a.faculty_id
  JOIN rooms r ON r.id=e.room_id`;
academic.get('/activities',async(req,res)=>{
  allow(req.user,'admin','hod','coordinator','teacher','faculty','cr');
  const u=req.user;
  let extra='';
  const args:any[]=[];
  if(u.role==='cr'){extra+=' AND a.faculty_id IN (SELECT id FROM users WHERE role=\'cr\' AND section_id=s.id)';}
  else if(u.role==='faculty'){extra+=' AND (e.faculty_id=? OR EXISTS(SELECT 1 FROM affected af WHERE af.entry_id=e.id AND af.substitute_id=?))';args.push(u.id,u.id);}
  else if(u.role==='teacher'){extra+=' AND s.section_id IS NOT NULL AND EXISTS(SELECT 1 FROM users t WHERE t.role=\'teacher\' AND t.section_id=s.id AND t.id=?)';args.push(u.id);}
  else if(u.role==='coordinator'){extra+=' AND s.year_id=? AND s.semester=? AND EXISTS(SELECT 1 FROM users c WHERE c.role=\'coordinator\' AND c.department_id=s.department_id AND c.id=?)';args.push(u.section_id?0:0,u.section_id?0:0,u.id);}
  else if(u.role==='hod'){extra+=' AND s.department_id=?';args.push(u.department_id);}
  const [filter,filterArgs]=scope(req.user,'s','a.faculty_id');
  const data=await rows(activitySelect+' WHERE '+filter+extra+' ORDER BY a.class_date DESC,a.id DESC LIMIT 200',[...filterArgs,...args]);
  for(const item of data) item.history=await rows('SELECT ap.stage,ap.decision,ap.remarks,ap.created_at,u.name reviewer FROM approvals ap JOIN users u ON u.id=ap.user_id WHERE activity_id=? ORDER BY ap.id',[item.id]);
  res.json(data);
});
academic.post('/activities',async(req,res)=>{
  const u=req.user;
  allow(u,'cr');
  try {
  const b=z.object({entry_id:id,unit_id:id,class_date:z.string(),method:z.string().trim().min(1).max(100),assignment:z.string().max(1000),remarks:z.string().default(''),latitude:z.number().optional(),longitude:z.number().optional()}).parse(req.body);
  const classDateStr=String(b.class_date);
  const [entry]=await rows(`SELECT e.id,e.section_id,e.faculty_id,e.room_id,af.substitute_id,s.department_id,s.year_id,s.semester,s.name section_name
    FROM entries e JOIN sections s ON s.id=e.section_id JOIN generations g ON g.id=e.generation_id
    JOIN periods p ON p.id=e.period_id JOIN requirements q ON q.id=e.requirement_id JOIN syllabus sy ON sy.id=? AND sy.subject_id=q.subject_id
    LEFT JOIN affected af ON af.entry_id=e.id AND af.class_date=? AND NOT af.cancelled
    WHERE e.id=? AND g.status IN ('published','archived')`,[b.unit_id,classDateStr,b.entry_id]);
  if(!entry) throw new HttpError(422,'Invalid entry, date, or syllabus topic.');
  const classDay=(new Date(classDateStr+'T00:00:00Z').getUTCDay()||7);
  const [period]=await rows('SELECT day FROM periods WHERE id=(SELECT period_id FROM entries WHERE id=?)',[b.entry_id]);
  if(!period||period.day!==classDay) throw new HttpError(422,'Choose an assigned period on that date.');
  let locationOk=true;
  if(entry.room_id&&b.latitude!==undefined&&b.longitude!==undefined){
    const [room]=await rows('SELECT latitude,longitude FROM rooms WHERE id=?',[entry.room_id]);
    if(room&&room.latitude&&room.longitude){
      const dist=haversine(Number(b.latitude),Number(b.longitude),Number(room.latitude),Number(room.longitude));
      locationOk=dist<=0.05;
    }
  }
  const responsibleUser=entry.substitute_id??entry.faculty_id;
  const result=await write('INSERT INTO activities(entry_id,faculty_id,unit_id,class_date,method,assignment,remarks,latitude,longitude,location_verified,stage) VALUES(?,?,?,?,?,?,?,?,?,?,\'faculty\')',[b.entry_id,responsibleUser,b.unit_id,classDateStr,b.method,b.assignment,b.remarks??null,b.latitude??null,b.longitude??null,locationOk]);
  await notify([responsibleUser],'Work Done','activity:'+result.insertId+':faculty',`CR submitted Work Done for ${entry.section_name} on ${classDateStr}. Awaiting your approval.`);
  res.status(201).json({id:result.insertId,locationVerified:locationOk});
  } catch(e:any){console.error('ACTIVITY CREATE ERROR',e);res.status(500).json({message:e.message??String(e)});}
});
academic.post('/activities/:id/decision',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher','faculty','cr');
  const activity=id.parse(req.params.id);
  const b=z.object({approve:z.boolean(),remarks}).parse(req.body);
  const [a]=await rows(`SELECT a.*,e.section_id,e.faculty_id,e.room_id,af.substitute_id,s.department_id,s.year_id,s.semester,s.name section_name
    FROM activities a JOIN entries e ON e.id=a.entry_id JOIN sections s ON s.id=e.section_id
    LEFT JOIN affected af ON af.entry_id=e.id AND af.class_date=a.class_date AND NOT af.cancelled
    WHERE a.id=?`,[activity]);
  if(!a) throw new HttpError(404,'Activity unavailable.');
  // Determine who can approve based on current stage
  let canApprove=false;
  let nextStage:string;
  const stages:Record<string,string>={faculty:'teacher',teacher:'coordinator',coordinator:'hod',hod:'approved'};
  if(a.stage==='faculty'){
    const approverId=a.substitute_id??a.faculty_id;
    canApprove=u.id===approverId||u.role==='admin';
    nextStage=stages.faculty;
  }else if(a.stage==='teacher'){
    const [teacher]=await rows('SELECT id FROM users WHERE role=\'teacher\' AND section_id=? AND active=TRUE AND id=? LIMIT 1',[a.section_id,u.id]);
    canApprove=!!teacher||u.role==='admin';
    nextStage=stages.teacher;
  }else if(a.stage==='coordinator'){
    const [coord]=await rows('SELECT id FROM users WHERE role=\'coordinator\' AND department_id=? AND section_id=? AND active=TRUE AND id=? LIMIT 1',[a.department_id,a.section_id,u.id]);
    canApprove=!!coord||u.role==='admin';
    nextStage=stages.coordinator;
  }else if(a.stage==='hod'){
    canApprove=(u.role==='hod'&&u.department_id===a.department_id)||u.role==='admin';
    nextStage=stages.hod;
  }else{
    throw new HttpError(409,'This activity has already been decided.');
  }
  if(!canApprove) throw new HttpError(403,'You are not authorized to approve this activity at this stage.');
  const finalStage=b.approve?nextStage:'rejected';
  await transaction(async db=>{
    await write('INSERT INTO approvals(activity_id,user_id,stage,decision,remarks) VALUES(?,?,?,?,?)',[activity,u.id,a.stage,b.approve,b.remarks??null],db);
    await write('UPDATE activities SET stage=?,location_verified=CASE WHEN stage=\'faculty\' THEN location_verified ELSE location_verified END WHERE id=?',[finalStage,activity],db);
    await audit(u,'activity '+finalStage,activity,db);
  });
  // Notify next approver(s)
  let notifyIds:number[]=[a.faculty_id];
  if(b.approve&&nextStage==='teacher'){
    const teachers=await rows('SELECT id FROM users WHERE role=\'teacher\' AND section_id=? AND active=TRUE',[a.section_id]);
    notifyIds=teachers.map(t=>t.id);
  }else if(b.approve&&nextStage==='coordinator'){
    const coords=await rows('SELECT id FROM users WHERE role=\'coordinator\' AND department_id=? AND section_id=? AND active=TRUE',[a.department_id,a.section_id]);
    notifyIds=coords.map(c=>c.id);
  }else if(b.approve&&nextStage==='hod'){
    const hods=await rows('SELECT id FROM users WHERE role=\'hod\' AND department_id=? AND active=TRUE',[a.department_id]);
    notifyIds=hods.map(h=>h.id);
  }
  await notify(notifyIds,'Work Done','activity:'+activity+':'+nextStage,`Work Done #${activity} moved to ${nextStage}.${b.remarks?' Remarks: '+b.remarks:''}`);
  res.json({stage:finalStage});
});
function haversine(lat1:number,lon1:number,lat2:number,lon2:number):number{
  const R=6371;
  const toRad=(x:number)=>x*Math.PI/180;
  const dLat=toRad(lat2-lat1);const dLon=toRad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
academic.get('/progress',async(req,res)=>{
  const [filter,args]=scope(req.user);
  res.json(await rows(`SELECT q.id,s.name section,s.semester,d.code department,sub.code,sub.name subject,
    COUNT(DISTINCT sy.id) total,COUNT(DISTINCT a.unit_id) completed
    FROM requirements q JOIN sections s ON s.id=q.section_id JOIN departments d ON d.id=s.department_id JOIN subjects sub ON sub.id=q.subject_id
    LEFT JOIN syllabus sy ON sy.subject_id=sub.id LEFT JOIN entries e ON e.requirement_id=q.id
    LEFT JOIN activities a ON a.entry_id=e.id AND a.unit_id=sy.id AND a.stage='approved'
    WHERE `+filter+' GROUP BY q.id,s.name,s.semester,d.code,sub.code,sub.name ORDER BY d.code,s.semester,s.name,sub.code',args));
});
academic.get('/curriculum',async(req,res)=>{
  const [filter,args]=scope(req.user);
  const result=await rows(`SELECT q.id,q.theory,q.practical,sub.id subject_id,sub.code,sub.name,sub.specialization,d.code handling_department,s.name section,s.semester,
    sy.id topic_id,sy.topic,EXISTS(SELECT 1 FROM activities a JOIN entries ae ON ae.id=a.entry_id WHERE ae.requirement_id=q.id AND a.unit_id=sy.id AND a.stage='approved') completed
    FROM requirements q JOIN sections s ON s.id=q.section_id JOIN subjects sub ON sub.id=q.subject_id JOIN departments d ON d.id=sub.handling_id
    LEFT JOIN syllabus sy ON sy.subject_id=sub.id WHERE `+(req.user.role==='faculty'?'EXISTS(SELECT 1 FROM eligibility x WHERE x.subject_id=sub.id AND x.faculty_id=?)':filter)+' ORDER BY sub.code,s.semester,s.name,sy.id',args);
  const modules=new Map();
  for(const row of result){
    const {topic_id,topic,completed,...course}=row;
    if(!modules.has(row.id)) modules.set(row.id,{...course,topics:[]});
    if(topic_id)modules.get(row.id).topics.push({id:topic_id,topic,completed});
  }
  res.json([...modules.values()]);
});
academic.get('/announcements',async(req,res)=>{
  res.json(await rows('SELECT a.id,a.title,a.body,a.created_at,u.name author FROM announcements a JOIN users u ON u.id=a.user_id WHERE (? OR a.department_id IS NULL OR a.department_id=?) ORDER BY a.id DESC LIMIT 100',[req.user.role==='admin',req.user.department_id]));
});
academic.post('/announcements',async(req,res)=>{
  allow(req.user,'admin','hod');
  const b=z.object({title:z.string().trim().min(1).max(160),body:z.string().trim().min(1).max(2000)}).parse(req.body);
  const department=req.user.role==='hod'?req.user.department_id:null;
  const result=await write('INSERT INTO announcements(user_id,department_id,title,body) VALUES(?,?,?,?)',[req.user.id,department,b.title,b.body]);
  const people=await rows('SELECT id FROM users WHERE active AND (? IS NULL OR department_id=?)',[department,department]);
  await notify(people.map(p=>p.id),'Announcement','announcement:'+result.insertId,b.title);
  res.status(201).json({id:result.insertId});
});
const values=z.number().min(0).max(100);
const assessment=z.object({student_id:id,attendance:values,internal_marks:values,assignment_score:values,previous_result:values});
function studentScope(user:User):[string,any[]] {
  return user.role==='student'?['u.id=?',[user.id]]:scope(user);
}
const performanceSelect=`SELECT a.*,u.name student,d.code department,s.name section,p.id prediction_id,p.result
  FROM assessments a JOIN users u ON u.id=a.student_id JOIN sections s ON s.id=u.section_id JOIN departments d ON d.id=s.department_id
  LEFT JOIN predictions p ON p.id=(SELECT MAX(id) FROM predictions WHERE assessment_id=a.id)`;
academic.get('/performance',async(req,res)=>{
  allow(req.user,'admin','hod','coordinator','teacher','student');
  const [filter,args]=studentScope(req.user);
  const data=await rows(performanceSelect+' WHERE '+filter+' ORDER BY a.id DESC LIMIT 200',args);
  res.json(data.map(d=>({...d,result:typeof d.result==='string'?JSON.parse(d.result):d.result})));
});
academic.get('/model-info',async(req,res)=>{
  allow(req.user,'admin','hod','coordinator','teacher','student');
  res.json(await service(config.ML_SERVICE_URL,'/api/v1/model-info'));
});
academic.post('/performance',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher');
  const b=assessment.parse(req.body);
  const [filter,args]=studentScope(u);
  const [student]=await rows("SELECT u.id FROM users u JOIN sections s ON s.id=u.section_id WHERE u.id=? AND u.role='student' AND u.active AND "+filter,[b.student_id,...args]);
  if(!student) throw new HttpError(404,'Student unavailable in your scope.');
  const result=await write('INSERT INTO assessments(student_id,attendance,internal_marks,assignment_score,previous_result) VALUES(?,?,?,?,?)',Object.values(b));
  res.status(201).json({id:result.insertId});
});
academic.post('/performance/:id/predict',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher');
  const [filter,args]=studentScope(u);
  const [record]=await rows(performanceSelect+' WHERE a.id=? AND '+filter,[id.parse(req.params.id),...args]);
  if(!record) throw new HttpError(404,'Assessment unavailable.');
  const metrics=Object.fromEntries(['attendance','internal_marks','assignment_score','previous_result'].map(k=>[k,Number(record[k])]));
  const prediction=await service(config.ML_SERVICE_URL,'/api/v1/predict-performance',metrics);
  const result=await write('INSERT INTO predictions(assessment_id,result) VALUES(?,?)',[record.id,JSON.stringify(prediction)]);
  if(prediction.risk==='high') await notify([record.student_id],'Academic support','assessment:'+record.id,'A new academic support insight is available in Performance.');
  res.status(201).json({id:result.insertId,...prediction});
});
