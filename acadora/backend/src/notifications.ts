import {EventEmitter} from 'node:events';
import nodemailer from 'nodemailer';
import {rows,write} from './db.js';

export const events=new EventEmitter();
const smtp=process.env.SMTP_HOST && process.env.SMTP_FROM ? nodemailer.createTransport({
  host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),
  secure:Number(process.env.SMTP_PORT)===465,
  auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD}:undefined,
}) : undefined;

export const emailConfigured=Boolean(smtp);
export async function sendMail(email:string,subject:string,text:string) {
  if(!smtp) return;
  await smtp.sendMail({from:process.env.SMTP_FROM,to:email,subject,text});
}
export async function notify(ids:number[],category:string,key:string,message:string) {
  for(const id of new Set(ids)) {
    const result=await write('INSERT INTO notifications(user_id,category,event_key,message) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE id=id',[id,category,key,message]);
    if(result.affectedRows!==1 || !result.insertId) continue;
    events.emit('notification',id);
    if(smtp) {
      const [user]=await rows('SELECT email FROM users WHERE id=?',[id]);
      if(user) void sendMail(user.email,'ACADORA · '+category,message).catch(()=>console.error('Email delivery failed',key,id));
    }
  }
}
export async function audience(sectionId:number,role?:string) {
  const people=await rows(`SELECT u.id FROM users u JOIN sections s ON s.id=?
    WHERE u.active AND (u.role='admin' OR (u.role='hod' AND u.department_id=s.department_id)
    OR (u.role='coordinator' AND u.department_id=s.department_id AND EXISTS(SELECT 1 FROM sections own WHERE own.id=u.section_id AND own.semester=s.semester AND own.year_id=s.year_id))
    OR u.section_id=s.id) AND (? IS NULL OR u.role=?)`,[sectionId,role??null,role??null]);
  return people.map(person=>person.id as number);
}
