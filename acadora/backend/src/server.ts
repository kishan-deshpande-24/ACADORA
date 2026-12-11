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
import {config,HttpError,pool,rows,write,transaction} from './db.js';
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
  await pool.query('SELECT COUNT(*) FROM users');
  server.listen(config.PORT,'127.0.0.1',()=>console.log('ACADORA API listening on '+config.PORT));
} catch {
  console.error('Unable to connect to the configured database. Check .env and run the migration.');
  process.exitCode=1;
  await pool.end();
}
