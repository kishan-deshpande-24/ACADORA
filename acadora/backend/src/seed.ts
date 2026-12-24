import {readFile} from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import {ensureIdentityColumns,pool,rows,write,transaction} from './db.js';

const sql=await readFile('database/schema.sql','utf8');
try {
  await ensureIdentityColumns();
  for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean)) await pool.query(statement);
  if(!process.argv.includes('--schema-only')){
    const password=process.env.DEMO_PASSWORD;
    if(!password||password.length<10||password.length>64) throw new Error('Set DEMO_PASSWORD to 10–64 characters before seeding.');
    const hash=await bcrypt.hash(password,12);
    await transaction(async db=>{
      for(const [code,name] of [['CSE','Computer Science and Engineering'],['AIML','Artificial Intelligence and Machine Learning'],['ECE','Electronics and Communication Engineering'],['ISE','Information Science and Engineering'],['MECH','Mechanical Engineering'],['CIVIL','Civil Engineering'],['BS','Basic Science']]){
        await write('INSERT IGNORE INTO departments(code,name) VALUES(?,?)',[code,name],db);
      }
      const [cse]=await rows("SELECT id FROM departments WHERE code='CSE'",[],db);
      await write("INSERT IGNORE INTO academic_years(name) VALUES('2026–27')",[],db);
      const [year]=await rows("SELECT id FROM academic_years WHERE name='2026–27'",[],db);
      await write("INSERT IGNORE INTO sections(department_id,year_id,semester,name,size) VALUES(?,?,5,'A',40)",[cse.id,year.id],db);
      const [section]=await rows("SELECT id FROM sections WHERE department_id=? AND year_id=? AND semester=5 AND name='A'",[cse.id,year.id],db);
      const people=[['admin','Ananya Rao','admin',null],['hod','Dr. Meera Desai','hod',null],['coordinator','Nikhil Patil','coordinator',null],['teacher','Sneha Kulkarni','teacher',null],['faculty','Prof. Aditi Sharma','faculty','Computing'],['cover','Prof. Rohan Joshi','faculty','Computing'],['cr','Arjun Mehta','cr',null],['student','Ishita Naik','student',null]];
      for(const [index,[login,name,role,specialization]] of people.entries()){
        const isStaff=role!=='student';
        const usn=role==='student'?'USN'+String(2026+index).padStart(4,'0'):null;
        const faculty_id=isStaff?'FAC'+String(100+index):null;
        await write('INSERT IGNORE INTO users(name,email,password_hash,role,department_id,section_id,specialization,usn,date_of_birth,faculty_id,approved) VALUES(?,?,?,?,?,?,?,?,?,?,1)',[name,login+'@acadora.example',hash,role,role==='admin'?null:cse.id,['coordinator','teacher','cr','student'].includes(String(role))?section.id:null,specialization,usn,'2001-01-01',faculty_id],db);
      }
      for(const [name,kind,capacity] of [['CSE 204','theory',45],['West 106','theory',65],['Systems Lab','lab',42]]){
        await write('INSERT IGNORE INTO rooms(name,kind,capacity) VALUES(?,?,?)',[name,kind,capacity],db);
      }
      for(const [code,name,theory,practical,topics] of [
        ['BCS501','Software Engineering',3,0,['Software process models','Requirements engineering','Software architecture']],
        ['BCS502','Computer Networks',3,1,['Network models','Routing protocols','Transport layer']],
        ['BCS503','Theory of Computation',3,0,['Finite automata','Regular expressions','Context-free grammars']],
        ['BCS515','Artificial Intelligence',2,1,['Intelligent agents','Search strategies','Knowledge representation']],
      ] as const){
        await write("INSERT IGNORE INTO subjects(code,name,department_id,handling_id,specialization) VALUES(?,?,?,?,'Computing')",[code,name,cse.id,cse.id],db);
        const [sub]=await rows('SELECT id FROM subjects WHERE code=?',[code],db);
        await write('INSERT IGNORE INTO eligibility SELECT ?,id FROM users WHERE email IN (?,?)',[sub.id,'faculty@acadora.example','cover@acadora.example'],db);
        await write('INSERT IGNORE INTO requirements(subject_id,section_id,theory,practical) VALUES(?,?,?,?)',[sub.id,section.id,theory,practical],db);
        for(const topic of topics) await write('INSERT IGNORE INTO syllabus(subject_id,topic) VALUES(?,?)',[sub.id,topic],db);
      }
      for(let day=1;day<=5;day++){
        for(const [start,end,isBreak] of [['09:00','10:00',false],['10:00','11:00',false],['11:00','11:15',true],['11:15','12:15',false],['12:15','13:15',false],['13:15','14:00',true],['14:00','15:00',false],['15:00','16:00',false]]){
          await write('INSERT IGNORE INTO periods(day,start_time,end_time,is_break) VALUES(?,?,?,?)',[day,start,end,isBreak],db);
        }
      }
      const [admin]=await rows("SELECT id FROM users WHERE email='admin@acadora.example'",[],db);
      const [announcement]=await rows("SELECT id FROM announcements WHERE title='Welcome to ACADORA'",[],db);
      if(!announcement) await write('INSERT INTO announcements(user_id,title,body) VALUES(?,?,?)',[admin.id,'Welcome to ACADORA','This local demonstration uses fictional accounts and sample curriculum. The administrator can generate and publish the first timetable from the Timetable workspace.'],db);
    });
  }
  console.log('ACADORA database is ready.');
} finally { await pool.end(); }
