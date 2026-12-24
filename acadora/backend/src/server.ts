import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {rateLimit} from 'express-rate-limit';
import {Server} from 'socket.io';
import {z,ZodError} from 'zod';
import bcrypt from 'bcryptjs';
import {authenticate,identify,tokenFor,allow} from './auth.js';
import {ensureIdentityColumns,config,HttpError,pool,rows,write,transaction} from './db.js';
import {catalog} from './catalog.js';
import {academic} from './academic.js';
import {dashboard,timetable,id} from './timetable.js';
import {reports} from './reports.js';
import {emailConfigured,events,sendMail} from './notifications.js';

const app=express();
const server=createServer(app);
const io=new Server(server,{cors:{origin:config.FRONTEND_URL}});
io.use(async(socket,next)=>{
  try {
    const user=await identify(String(socket.handshake.auth.token??''));
    socket.data.userId=user.id;
    next();
  } catch {next(new Error('Sign in to receive notifications.'));}
});
io.on('connection',socket=>{void socket.join('user:'+socket.data.userId);});
events.on('notification',(user:number)=>io.to('user:'+user).emit('notification'));
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({origin:config.FRONTEND_URL,exposedHeaders:['Content-Disposition']}));
app.use(express.json({limit:'128kb'}));
app.use('/api',rateLimit({windowMs:60000,limit:240}));
const authLimits=rateLimit({windowMs:60000,limit:18,message:{message:'Too many sign-in attempts. Try again in a minute.'}});
app.get('/api/health',async(_req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',database:'connected'});});
app.post('/api/auth/login',authLimits,async(req,res)=>{
  const input=z.object({email:z.email().max(254),password:z.string().min(1).max(64)}).parse(req.body);
  const [user]=await rows('SELECT id,password_hash FROM users WHERE email=? AND active',[input.email]);
  const passwordMatches=await bcrypt.compare(input.password,user?.password_hash??'$2b$12$3Kjqu.8LNoTwKZKTkTBKEeqvFPe5/lnkRGjSpkORcBr/U7qdnlyHy');
  if(!user||!passwordMatches) throw new HttpError(401,'Email or password is incorrect.');
  const token=tokenFor(user.id);
  res.json({token,user:await identify(token)});
});
const numId=z.coerce.number().int().positive();
const staffRoles=['hod','coordinator','teacher','faculty','cr'] as const;
app.post('/api/auth/login/student',authLimits,async(req,res)=>{
  const input=z.object({usn:z.string().trim().min(1).max(20),date_of_birth:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),department_id:numId.nullable().optional(),section_id:numId.nullable().optional(),semester:numId.nullable().optional()}).parse(req.body);
  const [user]=await rows<{id:number;usn:string;date_of_birth:string;role:string;department_id:number|null;section_id:number|null;approved:boolean;active:boolean}>('SELECT id,usn,date_of_birth,role,department_id,section_id,approved,active FROM users WHERE usn=? AND role=\'student\'',[input.usn]);
  if(!user||!user.active||user.date_of_birth!==input.date_of_birth) throw new HttpError(401,'USN or date of birth is incorrect.');
  if(input.department_id&&user.department_id!==input.department_id) throw new HttpError(401,'Department does not match this USN.');
  if(input.section_id&&user.section_id!==input.section_id) throw new HttpError(401,'Section does not match this USN.');
  if(input.semester){const [section]=await rows<{semester:number}>('SELECT semester FROM sections WHERE id=?',[user.section_id]);if(!section||section.semester!==input.semester) throw new HttpError(401,'Semester does not match this USN.');}
  if(!user.approved) throw new HttpError(403,'Your account awaits approval by your class teacher.');
  const token=tokenFor(user.id);
  res.json({token,user:await identify(token)});
});
app.post('/api/auth/login/faculty',authLimits,async(req,res)=>{
  const input=z.object({faculty_id:z.string().trim().min(1).max(24),department_id:numId,role:z.enum(staffRoles),specialization:z.string().trim().max(80).nullable().optional()}).parse(req.body);
  const [user]=await rows<{id:number;role:string;department_id:number;specialization:string|null;faculty_id:string;approved:boolean;active:boolean}>('SELECT id,role,department_id,specialization,faculty_id,approved,active FROM users WHERE faculty_id=? AND department_id=? AND active AND role IN (\'hod\',\'coordinator\',\'teacher\',\'faculty\',\'cr\')',[input.faculty_id,input.department_id]);
  if(!user||user.role!==input.role) throw new HttpError(401,'Faculty ID, department or role is incorrect.');
  if(input.specialization&&user.specialization!==input.specialization) throw new HttpError(401,'Specialization does not match this faculty ID.');
  if(!user.approved) throw new HttpError(403,'Your account awaits approval by the super admin.');
  const token=tokenFor(user.id);
  res.json({token,user:await identify(token)});
});
app.post('/api/auth/login/admin',authLimits,async(req,res)=>{
  const input=z.object({admin_id:z.string().trim().min(1).max(24),password:z.string().min(1).max(64)}).parse(req.body);
  const [user]=await rows<{id:number;password_hash:string;active:boolean;approved:boolean;faculty_id:string}>('SELECT id,password_hash,active,approved,faculty_id FROM users WHERE faculty_id=? AND role=\'admin\'',[input.admin_id]);
  const passwordMatches=await bcrypt.compare(input.password,user?.password_hash??'$2b$12$3Kjqu.8LNoTwKZKTkTBKEeqvFPe5/lnkRGjSpkORcBr/U7qdnlyHy');
  if(!user||!user.active||!passwordMatches) throw new HttpError(401,'Admin ID or password is incorrect.');
  if(!user.approved) throw new HttpError(403,'Your account awaits approval by the super admin.');
  const token=tokenFor(user.id);
  res.json({token,user:await identify(token)});
});
app.get('/api/login/departments',async(_req,res)=>{res.json(await rows('SELECT id,code,name FROM departments WHERE active ORDER BY code'));});
app.get('/api/login/sections',async(req,res)=>{const d=numId.parse(req.query.department_id);res.json(await rows('SELECT id,name,semester,year_id FROM sections WHERE department_id=? ORDER BY semester,name',[d]));});
app.get('/api/login/subjects',async(req,res)=>{const d=numId.parse(req.query.department_id);res.json(await rows('SELECT id,code,name,specialization FROM subjects WHERE department_id=? OR handling_id=? ORDER BY code',[d,d]));});
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
app.post('/api/auth/forgot',authLimits,async(req,res)=>{
  const {email}=z.object({email:z.email().max(254)}).parse(req.body);
  if(!emailConfigured) throw new HttpError(503,'Password reset email is unavailable. Contact your ACADORA administrator.');
  const [user]=await rows('SELECT id FROM users WHERE email=? AND active',[email]);
  if(user){
    const token=randomBytes(32).toString('hex');
    await write('INSERT INTO password_resets VALUES(?,?,DATE_ADD(NOW(),INTERVAL 20 MINUTE))',[digest(token),user.id]);
    const url=new URL('/reset',config.FRONTEND_URL);
    url.searchParams.set('token',token);
    void sendMail(email,'Reset your ACADORA password','Open '+url.toString()+' within 20 minutes.').catch(()=>console.error('Reset email failed.'));
  }
  res.json({message:'If the account is active, a reset link will be emailed.'});
});
app.post('/api/auth/reset',authLimits,async(req,res)=>{
  const {token,password}=z.object({token:z.string().regex(/^[a-f0-9]{64}$/),password:z.string().min(10).max(64)}).parse(req.body);
  await transaction(async db=>{
    const [reset]=await rows('SELECT user_id FROM password_resets WHERE token_hash=? AND expires>NOW() FOR UPDATE',[digest(token)],db);
    if(!reset) throw new HttpError(422,'Reset link is invalid or expired.');
    await write('UPDATE users SET password_hash=? WHERE id=?',[await bcrypt.hash(password,12),reset.user_id],db);
    await write('DELETE FROM password_resets WHERE user_id=?',[reset.user_id],db);
  });
  res.json({message:'Password updated.'});
});
app.use('/api',authenticate);
app.get('/api/approvals/faculty',async(req,res)=>{allow(req.user,'admin');res.json(await rows('SELECT id,name,email,role,department_id,specialization,faculty_id FROM users WHERE approved=0 AND role IN (\'hod\',\'coordinator\',\'teacher\',\'faculty\',\'cr\') ORDER BY id'));});
app.get('/api/approvals/students',async(req,res)=>{allow(req.user,'teacher');res.json(await rows('SELECT id,name,email,usn,department_id,section_id FROM users WHERE approved=0 AND role=\'student\' AND section_id=? ORDER BY name',[req.user.section_id]));});
app.post('/api/approvals/:kind/:userId',async(req,res)=>{
  const userId=numId.parse(req.params.userId);
  if(req.params.kind==='faculty'){allow(req.user,'admin');await write('UPDATE users SET approved=1,approved_by=? WHERE id=? AND approved=0 AND role IN (\'hod\',\'coordinator\',\'teacher\',\'faculty\',\'cr\')',[req.user.id,userId]);}
  else if(req.params.kind==='student'){allow(req.user,'teacher');await write('UPDATE users SET approved=1,approved_by=? WHERE id=? AND approved=0 AND role=\'student\' AND section_id=?',[req.user.id,userId,req.user.section_id]);}
  else throw new HttpError(404,'Approval type unavailable.');
  res.json({ok:true});
});
app.get('/api/auth/me',(req,res)=>{res.json(req.user);});
app.patch('/api/auth/me',async(req,res)=>{
  const {name}=z.object({name:z.string().trim().min(1).max(120)}).parse(req.body);
  await write('UPDATE users SET name=? WHERE id=?',[name,req.user.id]);
  res.json({...req.user,name});
});
app.get('/api/settings',(_req,res)=>{res.json({email:emailConfigured?'Configured':'Unavailable',token_hours:2});});
app.get('/api/notifications',async(req,res)=>{
  res.json(await rows('SELECT id,message,category,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 200',[req.user.id]));
});
app.post('/api/notifications/read-all',async(req,res)=>{
  await write('UPDATE notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL',[req.user.id]);
  res.json({ok:true});
});
app.post('/api/notifications/:id/read',async(req,res)=>{
  await write('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=? AND user_id=?',[id.parse(req.params.id),req.user.id]);
  res.json({ok:true});
});
app.get('/api/audit',async(req,res)=>{
  allow(req.user,'admin');
  res.json(await rows('SELECT a.*,u.name actor FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 250'));
});
app.use('/api/catalog',catalog);
app.use('/api/timetable',timetable);
app.use('/api/reports',reports);
app.use('/api',dashboard,academic);
app.use((_req,res)=>{res.status(404).json({message:'Page or API endpoint unavailable.'});});
app.use((error:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  if(error instanceof ZodError){res.status(422).json({message:error.issues.map(i=>i.path.join('.')+' · '+i.message).join(' / ')});return;}
  if(error instanceof HttpError){res.status(error.status).json({message:error.message});return;}
  if(error.code==='ER_DUP_ENTRY'){res.status(409).json({message:'This record already exists or conflicts with an existing assignment.'});return;}
  if(error.code==='ER_NO_REFERENCED_ROW_2'||error.code==='ER_ROW_IS_REFERENCED_2'){res.status(422).json({message:'A linked record is missing or in use.'});return;}
  if(error.code==='LIMIT_FILE_SIZE'){res.status(413).json({message:'The attachment exceeds 2 MB.'});return;}
  if(error.type==='entity.parse.failed'){res.status(400).json({message:'Invalid JSON body.'});return;}
  console.error('Request failed',error.code??error.name);
  res.status(500).json({message:'Something went wrong while processing the request.'});
});
try {
  await ensureIdentityColumns();
  await pool.query('SELECT COUNT(*) FROM users');
  server.listen(config.PORT,'127.0.0.1',()=>console.log('ACADORA API listening on '+config.PORT));
} catch {
  console.error('Unable to connect to the configured database. Check .env and run the migration.');
  process.exitCode=1;
  await pool.end();
}
