import 'dotenv/config';
import mysql, {type PoolConnection} from 'mysql2/promise';
import {z} from 'zod';

export const config = z.object({
  PORT:z.coerce.number().int().positive().default(4000),
  DATABASE_HOST:z.string().default('127.0.0.1'),
  DATABASE_PORT:z.coerce.number().int().positive().default(3306),
  DATABASE_USER:z.string().min(1), DATABASE_PASSWORD:z.string(),
  DATABASE_NAME:z.string().regex(/^\w+$/),
  JWT_ACCESS_SECRET:z.string().min(32),
  FRONTEND_URL:z.url().default('http://localhost:5173'),
  ML_SERVICE_URL:z.url().default('http://127.0.0.1:8001'),
  TIMETABLE_ENGINE_URL:z.url().default('http://127.0.0.1:8002'),
}).parse(process.env);

export const pool=mysql.createPool({host:config.DATABASE_HOST, port:config.DATABASE_PORT,user:config.DATABASE_USER,password:config.DATABASE_PASSWORD,database:config.DATABASE_NAME,dateStrings:true,timezone:'Z',connectionLimit:10});
export async function ensureIdentityColumns() {
  const [listed]=await pool.execute("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users'");
  const existing=(listed as any[]).map(c=>c.COLUMN_NAME);
  const have=new Set(existing);
  const add=(name:string,definition:string)=>{if(!have.has(name)) return pool.execute('ALTER TABLE users ADD COLUMN '+definition);};
  await add('usn','usn VARCHAR(20) NULL UNIQUE');
  await add('date_of_birth','date_of_birth DATE NULL');
  await add('faculty_id','faculty_id VARCHAR(24) NULL UNIQUE');
  await add('approved','approved TINYINT(1) NOT NULL DEFAULT 1');
  await add('approved_by','approved_by INT NULL');
}
export type DB=typeof pool|PoolConnection;
export async function rows<T=any>(sql:string, args:any[]=[], db:DB=pool):Promise<T[]> {
  const [result]=await db.execute(sql,args);
  return result as T[];
}
export async function write(sql:string,args:any[]=[],db:DB=pool) {
  const [result]=await db.execute<mysql.ResultSetHeader>(sql,args);
  return result;
}
export async function transaction<T>(fn:(db:PoolConnection)=>Promise<T>) {
  const db=await pool.getConnection();
  try { await db.beginTransaction(); const result=await fn(db); await db.commit(); return result; }
  catch(error) { await db.rollback(); throw error; }
  finally { db.release(); }
}
export class HttpError extends Error {
  constructor(public status:number,message:string) {super(message);}
}
