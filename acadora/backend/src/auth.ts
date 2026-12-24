import type {Request, Response, NextFunction} from 'express';
import jwt from 'jsonwebtoken';
import {config, HttpError, rows} from './db.js';

export const roles=['admin','hod','coordinator','teacher','faculty','cr','student'] as const;
export type User={id:number;name:string;email:string;role:typeof roles[number];department_id:number|null;section_id:number|null;specialization:string|null;usn:string|null;date_of_birth:string|null;faculty_id:string|null;approved:boolean};
declare global { namespace Express { interface Request {user:User} } }
const projection='id,name,email,role,department_id,section_id,specialization,usn,date_of_birth,faculty_id,approved';
export async function identify(token:string):Promise<User> {
  let id:number;
  try {id=Number((jwt.verify(token,config.JWT_ACCESS_SECRET,{algorithms:['HS256'],issuer:'acadora'}) as jwt.JwtPayload).sub);}
  catch {throw new HttpError(401,'Sign in to continue.');}
  if(!Number.isInteger(id)) throw new HttpError(401,'Invalid session.');
  const [user]=await rows<User>('SELECT '+projection+' FROM users WHERE id=? AND active=TRUE',[id]);
  if(!user) throw new HttpError(401,'Account unavailable.');
  return user;
}
export function tokenFor(id:number) {
  return jwt.sign({},config.JWT_ACCESS_SECRET,{subject:String(id),expiresIn:'2h',issuer:'acadora',algorithm:'HS256'});
}
export async function authenticate(req:Request,_res:Response,next:NextFunction) {
  req.user=await identify(req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]??'');
  next();
}
export function allow(user:User,...allowed:User['role'][]) {
  if(!allowed.includes(user.role)) throw new HttpError(403,'Your role cannot perform this action.');
}
export function scope(user:User,section='s',faculty='e.faculty_id'):[string,any[]] {
  if(user.role==='admin') return ['TRUE',[]];
  if(user.role==='faculty') return [faculty+'=?',[user.id]];
  if(user.role==='hod') return [section+'.department_id=?',[user.department_id]];
  if(user.role==='coordinator') return [section+'.department_id=? AND ('+section+'.year_id,'+section+'.semester) IN (SELECT year_id,semester FROM sections WHERE id=?)',[user.department_id,user.section_id]];
  return [section+'.id=?',[user.section_id]];
}
