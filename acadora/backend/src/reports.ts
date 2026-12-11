import {Router} from 'express';
import {z} from 'zod';
import Excel from 'exceljs';
import {allow,scope} from './auth.js';
import {rows} from './db.js';
import {id} from './timetable.js';

export const reports=Router();
reports.get('/',async(req,res)=>{
  allow(req.user,'admin','hod','coordinator','teacher');
  const q=z.object({department:id.optional(),year:id.optional(),semester:id.max(12).optional(),section:id.optional(),faculty:id.optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),format:z.literal('xlsx').optional()}).parse(req.query);
  const [scopeSql,scopeValues]=scope(req.user);
  const filters=[scopeSql];
  const values=[...scopeValues];
  for(const [key,column] of [['department','s.department_id'],['year','s.year_id'],['semester','s.semester'],['section','s.id']] as const){
    if(q[key]){filters.push(column+'=?');values.push(q[key]);}
  }
  const sectionFilter=filters.join(' AND ');
  const entryWhere=sectionFilter+(q.faculty?' AND e.faculty_id=?':'');
  const entryValues=q.faculty?[...values,q.faculty]:values;
  const dates=(column:string)=>{
    const clauses:string[]=[],args:string[]=[];
    if(q.from){clauses.push(column+'>=?');args.push(q.from);}
    if(q.to){clauses.push(column+'<=?');args.push(q.to);}
    return {clause:clauses.length?' AND '+clauses.join(' AND '):'',args};
  };
  const activityDates=dates('a.class_date');
  const leaveFilters=[
    'EXISTS(SELECT 1 FROM entries e JOIN sections s ON s.id=e.section_id JOIN generations g ON g.id=e.generation_id AND g.status=\'published\' WHERE e.faculty_id=l.faculty_id AND '+entryWhere+')',
  ];
  const leaveArgs=[...entryValues];
  if(q.from){leaveFilters.push('l.end_date>=?');leaveArgs.push(q.from);}
  if(q.to){leaveFilters.push('l.start_date<=?');leaveArgs.push(q.to);}
  const [rooms,activity,leaves,students]=await Promise.all([
    rows(`SELECT r.name room,r.kind,r.capacity,COUNT(e.id) booked,COALESCE(MAX(p.open_periods),0)-COALESCE(MAX(ra.blocked_periods),0) available
      FROM rooms r LEFT JOIN (
        SELECT COUNT(*) open_periods FROM periods WHERE NOT is_break
      ) p ON TRUE LEFT JOIN (
        SELECT a.room_id,COUNT(*) blocked_periods FROM room_availability a JOIN periods p ON p.id=a.period_id AND NOT p.is_break WHERE NOT a.available GROUP BY a.room_id
      ) ra ON ra.room_id=r.id LEFT JOIN (
        SELECT e.id,e.room_id FROM entries e JOIN sections s ON s.id=e.section_id JOIN generations g ON g.id=e.generation_id
        WHERE g.status='published' AND `+entryWhere+`
      ) e ON e.room_id=r.id GROUP BY r.id,r.name,r.kind,r.capacity ORDER BY r.kind,r.name`,entryValues),
    rows(`SELECT a.stage status,COUNT(*) total FROM activities a JOIN entries e ON e.id=a.entry_id JOIN sections s ON s.id=e.section_id
      WHERE `+entryWhere+activityDates.clause+' GROUP BY a.stage ORDER BY a.stage',[...entryValues,...activityDates.args]),
    rows('SELECT l.status,COUNT(*) total FROM leaves l WHERE '+leaveFilters.join(' AND ')+' GROUP BY l.status ORDER BY l.status',leaveArgs),
    rows(`SELECT d.code department,s.semester,s.name section,COUNT(u.id) students
      FROM sections s JOIN departments d ON d.id=s.department_id LEFT JOIN users u ON u.section_id=s.id AND u.active AND u.role='student'
      WHERE `+sectionFilter+' GROUP BY d.code,s.id,s.semester,s.name ORDER BY d.code,s.semester,s.name',values),
  ]);
  if(!q.format){res.json({rooms,activity,leaves,students});return;}
  const workbook=new Excel.Workbook();
  for(const [name,data,keys] of [
    ['Room utilization',rooms,['room','kind','capacity','booked','available']],
    ['Academic activity',activity,['status','total']],
    ['Faculty leave',leaves,['status','total']],
    ['Student counts',students,['department','semester','section','students']],
  ] as const){
    const sheet=workbook.addWorksheet(name);
    sheet.columns=keys.map(key=>({header:key,key,width:20}));
    sheet.addRows(data);sheet.getRow(1).font={bold:true};
  }
  res.attachment('acadora-academic-report.xlsx');
  await workbook.xlsx.write(res);
  res.end();
});
