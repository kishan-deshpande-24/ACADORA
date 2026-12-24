import {Router,type Request} from 'express';
import bcrypt from 'bcryptjs';
import {z} from 'zod';
import {HttpError,rows,write,transaction} from './db.js';
import {allow,roles} from './auth.js';

const id=z.coerce.number().int().positive();
const count=z.coerce.number().int().min(0);
const short=z.string().trim().min(1).max(120);
const flag=z.boolean();
const resource={
  departments:{fields:{code:short.max(24),name:short,active:flag},order:'name'},
  academic_years:{fields:{name:short.max(20)},order:'id DESC'},
  sections:{fields:{department_id:id,year_id:id,semester:id.max(12),name:short.max(20),size:id.max(1000)},order:'department_id,semester,name'},
  subjects:{fields:{code:short.max(24),name:short,department_id:id,handling_id:id,specialization:short.max(80)},order:'code'},
  rooms:{fields:{name:short.max(60),kind:z.enum(['theory','lab']),capacity:id.max(1000)},order:'name'},
  periods:{fields:{day:id.max(7),start_time:z.iso.time({precision:-1}),end_time:z.iso.time({precision:-1}),is_break:flag},order:'day,start_time'},
  requirements:{fields:{subject_id:id,section_id:id,theory:count.max(40),practical:count.max(40)},order:'id'},
  syllabus:{fields:{subject_id:id,topic:z.string().trim().min(1).max(180)},order:'id'},
} as const;
type Resource=keyof typeof resource;
export const catalog=Router();
catalog.get('/users',async(req,res)=>{
  const u=req.user;
  allow(u,'admin','hod','coordinator','teacher');
  const [filter,args]=u.role==='admin'?['TRUE',[]]:u.role==='hod'?['department_id=?',[u.department_id]]:u.role==='coordinator'?["role='student' AND section_id IN (SELECT id FROM sections WHERE department_id=? AND (year_id,semester) IN (SELECT year_id,semester FROM sections WHERE id=?))",[u.department_id,u.section_id]]:["role='student' AND section_id=?",[u.section_id]];
  res.json(await rows('SELECT id,name,email,role,department_id,section_id,specialization,usn,date_of_birth,faculty_id,approved,approved_by,workload_limit,active FROM users WHERE '+filter+' ORDER BY name',args));
});
const person=z.object({name:short,email:z.email().max(254),role:z.enum(roles),department_id:id.nullable().optional(),section_id:id.nullable().optional(),specialization:short.max(80).nullable().optional(),usn:z.string().trim().max(20).nullable().optional(),date_of_birth:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),faculty_id:z.string().trim().max(24).nullable().optional(),workload_limit:count.max(60).optional(),active:flag.optional(),password:z.string().min(10).max(64).optional()});
catalog.post('/users',async(req,res)=>{
  allow(req.user,'admin','hod');
  const {password,...body}=person.parse(req.body);
  const input={...body,workload_limit:body.workload_limit??18,active:body.active??true};
  await validatePerson(req.user,input);
  if(!password) throw new HttpError(422,'A password of at least 10 characters is required.');
  if(input.role==='student'&&(!input.usn||!input.date_of_birth)) throw new HttpError(422,'Students need a USN and date of birth.');
  if(input.role!=='student'&&!input.faculty_id) throw new HttpError(422,'Faculty/staff need a faculty ID.');
  const approved=input.role==='admin'?1:0;
  const result=await write('INSERT INTO users(name,email,role,department_id,section_id,specialization,usn,date_of_birth,faculty_id,workload_limit,active,approved,password_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',[input.name,input.email,input.role,input.department_id??null,input.section_id??null,input.specialization??null,input.usn??null,input.date_of_birth??null,input.faculty_id??null,input.workload_limit,input.active,approved,await bcrypt.hash(password,12)]);
  await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,'user created',result.insertId]);
  res.status(201).json({id:result.insertId});
});
async function validatePerson(user:Express.Request['user'],body:Omit<z.infer<typeof person>,'password'>) {
  if(user.role==='hod'&&(body.role!=='faculty'||body.department_id!==user.department_id)) throw new HttpError(403,'HODs can manage faculty in their department.');
  if(body.role!=='admin'&&!body.department_id) throw new HttpError(422,'Choose a department.');
  if(['coordinator','teacher','cr','student'].includes(body.role)&&!body.section_id) throw new HttpError(422,'Choose a section for this role.');
  if(body.section_id&&!(await rows('SELECT id FROM sections WHERE id=? AND department_id=?',[body.section_id,body.department_id])).length) throw new HttpError(422,'The section must belong to the selected department.');
}
catalog.put('/users/:id',async(req,res)=>{
  allow(req.user,'admin','hod');
  const userId=id.parse(req.params.id);
  const [existing]=await rows<any>('SELECT * FROM users WHERE id=?',[userId]);
  if(!existing) throw new HttpError(404,'User unavailable.');
  if(req.user.role==='hod'&&(existing.role!=='faculty'||existing.department_id!==req.user.department_id)) throw new HttpError(403,'This user is outside your scope.');
  const {password,...body}=person.parse(req.body);
  const input={...existing,...body,workload_limit:body.workload_limit??existing.workload_limit,active:body.active??existing.active};
  await validatePerson(req.user,input);
  if(userId===req.user.id&&(!input.active||input.role!==req.user.role)) throw new HttpError(422,'You cannot deactivate or change your own role.');
  await write('UPDATE users SET name=?,email=?,role=?,department_id=?,section_id=?,specialization=?,usn=?,date_of_birth=?,faculty_id=?,workload_limit=?,active=?'+(password?',password_hash=?':'')+' WHERE id=?',[input.name,input.email,input.role,input.department_id,input.section_id,input.specialization,input.usn,input.date_of_birth,input.faculty_id,input.workload_limit,input.active,...(password?[await bcrypt.hash(password,12)]:[]),userId]);
  res.json({id:userId});
});
catalog.get('/eligibility',async(req,res)=>{
  allow(req.user,'admin','hod');
  res.json(await rows('SELECT x.*, sub.code, u.name FROM eligibility x JOIN subjects sub ON sub.id=x.subject_id JOIN users u ON u.id=x.faculty_id WHERE (? IS NULL OR sub.department_id=?)',[req.user.role==='admin'?null:req.user.department_id,req.user.department_id]));
});
catalog.post('/eligibility',async(req,res)=>{
  allow(req.user,'admin','hod');
  const b=z.object({subject_id:id.optional(),subject_ids:z.array(id).optional(),faculty_id:id}).parse(req.body);
  const subjects=b.subject_ids?.length?b.subject_ids:(b.subject_id?[b.subject_id]:[]);
  if(!subjects.length) throw new HttpError(422,'Choose at least one subject.');
  for(const sid of subjects){
    const [match]=await rows("SELECT sub.department_id FROM subjects sub JOIN users u ON u.id=? AND u.active AND u.role='faculty' AND u.department_id=sub.handling_id AND u.specialization=sub.specialization WHERE sub.id=?",[b.faculty_id,sid]);
    if(!match) throw new HttpError(422,'Faculty must be active and match the handling department and specialization.');
    if(req.user.role==='hod'&&match.department_id!==req.user.department_id) throw new HttpError(403,'Subject outside your department.');
    await write('INSERT IGNORE INTO eligibility VALUES(?,?)',[sid,b.faculty_id]);
  }
  await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,'eligibility created',b.faculty_id]);
  res.status(201).json({faculty_id:b.faculty_id});
});
catalog.delete('/eligibility/:subject/:faculty',async(req,res)=>{
  allow(req.user,'admin','hod');
  await write('DELETE x FROM eligibility x JOIN subjects sub ON sub.id=x.subject_id WHERE x.subject_id=? AND x.faculty_id=? AND (? OR sub.department_id=?)',[id.parse(req.params.subject),id.parse(req.params.faculty),req.user.role==='admin',req.user.department_id]);
  res.status(204).end();
});
catalog.get('/availability',async(req,res)=>{
  allow(req.user,'admin','hod','faculty');
  res.json(await rows('SELECT a.*,u.name,p.day,p.start_time FROM availability a JOIN users u ON u.id=a.faculty_id JOIN periods p ON p.id=a.period_id WHERE (? OR (? AND u.department_id=?) OR u.id=?) ORDER BY p.day,p.start_time',[req.user.role==='admin',req.user.role==='hod',req.user.department_id,req.user.id]));
});
catalog.post('/availability',async(req,res)=>{
  allow(req.user,'admin','hod','faculty');
  const b=z.object({faculty_id:id,period_id:id,available:flag,preferred:flag}).parse(req.body);
  const [faculty]=await rows("SELECT department_id FROM users WHERE id=? AND role='faculty' AND active",[b.faculty_id]);
  if(!faculty||(req.user.role==='faculty'&&b.faculty_id!==req.user.id)||(req.user.role==='hod'&&faculty.department_id!==req.user.department_id)) throw new HttpError(403,'Faculty outside your scope.');
  await write('INSERT INTO availability VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE available=?,preferred=?',[b.faculty_id,b.period_id,b.available,b.preferred,b.available,b.preferred]);
  res.json(b);
});
catalog.get('/room_availability',async(req,res)=>{
  allow(req.user,'admin');
  res.json(await rows('SELECT * FROM room_availability ORDER BY room_id,period_id'));
});
catalog.post('/room_availability',async(req,res)=>{
  allow(req.user,'admin');
  const b=z.object({room_id:id,period_id:id,available:flag}).parse(req.body);
  await write('INSERT INTO room_availability VALUES(?,?,?) ON DUPLICATE KEY UPDATE available=?',[b.room_id,b.period_id,b.available,b.available]);
  res.json(b);
});
catalog.get('/:resource',async(req,res)=>{
  const key=req.params.resource as Resource;
  if(!Object.hasOwn(resource,key)) throw new HttpError(404,'Resource unavailable.');
  const u=req.user;
  let filter='TRUE',args:any[]=[];
  if(key==='requirements') {
    if(u.role==='hod') {filter='section_id IN (SELECT id FROM sections WHERE department_id=?)';args=[u.department_id];}
    else if(u.role==='coordinator') {filter='section_id IN (SELECT id FROM sections WHERE department_id=? AND (year_id,semester) IN (SELECT year_id,semester FROM sections WHERE id=?))';args=[u.department_id,u.section_id];}
    else if(u.role==='faculty') {filter='subject_id IN (SELECT subject_id FROM eligibility WHERE faculty_id=?)';args=[u.id];}
    else if(u.role!=='admin') {filter='section_id=?';args=[u.section_id];}
  }
  const q=typeof req.query.q==='string'?req.query.q.trim():'';
  const searchable=Object.hasOwn(resource[key].fields,'name')?'name':key==='syllabus'?'topic':null;
  if(q&&searchable){filter+=' AND '+searchable+' LIKE ?';args.push('%'+q.slice(0,120)+'%');}
  const page=z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page);
  res.json(await rows('SELECT * FROM '+key+' WHERE '+filter+' ORDER BY '+resource[key].order+' LIMIT 500 OFFSET '+((page-1)*500),args));
});
async function mutate(req:Request,res:import('express').Response) {
  const key=req.params.resource as Resource;
  if(!Object.hasOwn(resource,key)) throw new HttpError(404,'Resource unavailable.');
  const manager=key==='subjects'||key==='syllabus'||key==='requirements';
  if(key==='sections') allow(req.user,'admin','coordinator');
  else if(manager) allow(req.user,'admin','hod');
  else allow(req.user,'admin');
  const body=z.object(resource[key].fields).parse(req.body) as Record<string,any>;
  const rowId=req.params.id?id.parse(req.params.id):null;
  if(key==='periods'&&body.start_time>=body.end_time) throw new HttpError(422,'Period end must be after start.');
  if(key==='requirements'&&body.theory+body.practical===0) throw new HttpError(422,'Add at least one weekly period.');
  await transaction(async db=>{
    if(key==='periods'){
      await rows('SELECT id FROM periods ORDER BY id FOR UPDATE',[],db);
      const overlap=await rows('SELECT id FROM periods WHERE day=? AND start_time<? AND end_time>? AND (? IS NULL OR id<>?)',[body.day,body.end_time,body.start_time,rowId,rowId],db);
      if(overlap.length) throw new HttpError(422,'Period timing overlaps another period or break.');
    }
    const previous=rowId?(await rows('SELECT * FROM '+key+' WHERE id=? FOR UPDATE',[rowId],db))[0]:undefined;
    if(rowId&&!previous) throw new HttpError(404,'Record unavailable.');
    if(req.user.role==='hod') {
      for(const target of [body,previous].filter(Boolean)) {
        const department=key==='subjects'?target.department_id:(await rows('SELECT department_id FROM '+(key==='requirements'?'sections':'subjects')+' WHERE id=?',[key==='requirements'?target.section_id:target.subject_id],db))[0]?.department_id;
        if(department!==req.user.department_id) throw new HttpError(403,'Record outside your department.');
      }
    }
    if(req.user.role==='coordinator'){
      const [assigned]=await rows('SELECT department_id,semester,year_id FROM sections WHERE id=?',[req.user.section_id],db);
      for(const target of [body,previous].filter(Boolean)) if(target.department_id!==assigned?.department_id||target.semester!==assigned?.semester||target.year_id!==assigned?.year_id) throw new HttpError(403,'Section outside your assigned year.');
    }
    const columns=Object.keys(body),values=Object.values(body);
    const result=rowId?await write('UPDATE '+key+' SET '+columns.map(c=>c+'=?').join(',')+' WHERE id=?',[...values,rowId],db):await write('INSERT INTO '+key+' ('+columns.join(',')+') VALUES('+columns.map(()=>'?').join(',')+')',values,db);
    await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,key+(rowId?' updated':' created'),rowId??result.insertId],db);
    res.locals.entityId=rowId??result.insertId;
  });
  res.status(rowId?200:201).json({id:res.locals.entityId});
}
catalog.delete('/:resource/:id',async(req,res)=>{
  const key=req.params.resource as Resource;
  if(!Object.hasOwn(resource,key)) throw new HttpError(404,'Resource unavailable.');
  if(['eligibility','availability','room_availability'].includes(key)) throw new HttpError(404,'Resource unavailable.');
  const rowId=id.parse(req.params.id);
  if(key==='sections') allow(req.user,'admin','coordinator');
  else if(['subjects','syllabus','requirements'].includes(key)) allow(req.user,'admin','hod');
  else allow(req.user,'admin');
  if(req.user.role==='hod'){
    const [existing]=await rows('SELECT * FROM '+key+' WHERE id=?',[rowId]);
    if(!existing) throw new HttpError(404,'Record unavailable.');
    const department=key==='subjects'?existing.department_id:(await rows('SELECT department_id FROM '+(key==='requirements'?'sections':'subjects')+' WHERE id=?',[key==='requirements'?existing.section_id:existing.subject_id]))[0]?.department_id;
    if(department!==req.user.department_id) throw new HttpError(403,'Record outside your department.');
  }
  if(req.user.role==='coordinator'&&key==='sections'){
    const [assigned]=await rows('SELECT department_id,semester,year_id FROM sections WHERE id=?',[req.user.section_id]);
    const [target]=await rows('SELECT department_id,semester,year_id FROM sections WHERE id=?',[rowId]);
    if(!target||target.department_id!==assigned?.department_id||target.semester!==assigned?.semester||target.year_id!==assigned?.year_id) throw new HttpError(403,'Section outside your assigned year.');
  }
  await write('DELETE FROM '+key+' WHERE id=?',[rowId]);
  await write('INSERT INTO audit_logs(user_id,action,entity_id) VALUES(?,?,?)',[req.user.id,key+' deleted',rowId]);
  res.status(204).end();
});
