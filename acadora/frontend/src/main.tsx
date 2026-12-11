import {useEffect,useState,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Link,NavLink,Navigate,Route,Routes,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {QueryClient,QueryClientProvider,useQueryClient} from '@tanstack/react-query';
import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {MotionConfig,motion} from 'framer-motion';
import {Toaster} from 'react-hot-toast';
import {io} from 'socket.io-client';
import {Activity,Bell,BookOpen,Building2,CalendarDays,ChartNoAxesCombined,ChevronDown,ChevronRight,ClipboardCheck,Clock3,GraduationCap,LayoutDashboard,LogOut,Menu,Megaphone,Search,Settings2,Shield,Users,UserRound,Workflow,X,type LucideIcon} from 'lucide-react';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {api,days,errorMessage,roles,useData,useSession,type RecordRow,type Role,type User} from './api';
import {Catalog,catalogLinks} from './catalog';
import {Schedule} from './schedule';
import {Reports} from './reports';
import {Activities,Announcements,Audit,Coverage,Curriculum,Leaves,Notifications,Performance,Profile,Progress,Settings,Workloads} from './workflows';
import {Badge,Empty,Form,Heading,Modal,State} from './ui';
import './style.css';

const client=new QueryClient({defaultOptions:{queries:{staleTime:20000,refetchOnWindowFocus:true}}});
function Brand(){return <div className="brand"><img src="/favicon.svg" alt=""/><div><strong>ACADORA</strong><small>Academic workspace</small></div></div>;}
function Blueprint(){
  return <div className="blueprint" aria-hidden="true"><div className="blueprint-card"><div className="blueprint-stripe"><CalendarDays size={26}/><span/><span/></div><div className="blueprint-grid">{Array.from({length:20},(_,i)=><i key={i} className={[1,4,7,10,12,16,19].includes(i)?'occupied':''}/>)}</div></div><span className="blueprint-float"><GraduationCap size={34}/></span></div>;
}
const schema=z.object({email:z.email('Enter a valid email address.'),password:z.string().min(1,'Enter your password.')});
function AuthPage({mode='login'}:{mode?:'login'|'forgot'|'reset'}){
  const session=useSession(),navigate=useNavigate(),cache=useQueryClient();
  const [params]=useSearchParams();
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const form=useForm<z.infer<typeof schema>>({resolver:zodResolver(schema)});
  if(session.token&&mode==='login')return <Navigate to="/" replace/>;
  async function recover(path:string,data:unknown){
    setError('');setBusy(true);
    try{setMessage((await api.post(path,data)).data.message);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  return <main className="auth-page"><section className="auth-art"><Brand/><div className="auth-pitch"><div className="eyebrow">Academic operations</div><h1>A clearer view of campus.</h1><p>Orchestrating smarter academic experiences.</p><Blueprint/></div><div className="auth-foot"><Building2 size={17}/> College timetable & academic activity management</div></section>
    <div className="auth-main"><motion.div initial={{opacity:0,y:12}} animate={{opacity:1,y:0}} className="auth-form">
      <div className="mobile-brand"><Brand/></div><div className="eyebrow">ACADORA workspace</div>
      <h2>{mode==='login'?'Sign in':mode==='forgot'?'Forgot password':'Reset password'}</h2>
      <p>{mode==='login'?'Enter your college account details to continue.':mode==='forgot'?'Request a password reset link for your account.':'Choose a new password of at least 10 characters.'}</p>
      {error&&<div className="error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
      {mode==='login'?<form className="form" onSubmit={form.handleSubmit(async values=>{
        setError('');
        try{const data=(await api.post('/auth/login',values)).data;cache.clear();session.set(data.token);cache.setQueryData(['/auth/me'],data.user);navigate('/',{replace:true});}
        catch(e){setError(errorMessage(e));}
      })}>
        <label>Email address<input type="email" autoComplete="username" placeholder="name@college.edu" {...form.register('email')}/>{form.formState.errors.email&&<small role="alert">{form.formState.errors.email.message}</small>}</label>
        <label>Password<input type="password" autoComplete="current-password" placeholder="Enter your password" {...form.register('password')}/>{form.formState.errors.password&&<small role="alert">{form.formState.errors.password.message}</small>}</label>
        <Link to="/forgot" className="forgot">Forgot password?</Link><button className="primary" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting?'Signing in…':'Sign in'}</button>
      </form>:<><Form busy={busy} button={mode==='forgot'?'Send reset link':'Update password'} fields={mode==='forgot'?[{key:'email',type:'email',label:'Email address'}]:[{key:'password',type:'password',label:'New password',max:64}]} onSubmit={data=>void recover('/auth/'+mode,{...data,...(mode==='reset'?{token:params.get('token')}: {})})}/><Link to="/login" className="forgot">Back to sign in</Link></>}
    </motion.div></div>
  </main>;
}
type Item={path:string;label:string;icon:LucideIcon;roles?:Role[];element:(user:User)=>ReactNode};
const leaders:Role[]=['admin','hod','coordinator','teacher'];
const core:Item[]=[
  {path:'/',label:'Overview',icon:LayoutDashboard,element:u=><Overview user={u}/>},
  {path:'/timetable',label:'Timetable',icon:CalendarDays,element:u=><Schedule user={u}/>},
  {path:'/workload',label:'Faculty workload',icon:Users,roles:['admin','hod','coordinator','faculty'],element:()=> <Workloads/>},
  {path:'/leaves',label:'Leave requests',icon:Clock3,roles:['admin','hod','coordinator','faculty'],element:u=><Leaves user={u}/>},
  {path:'/substitutes',label:'Substitutions',icon:Workflow,element:u=><Coverage user={u}/>},
  {path:'/work-done',label:'Work Done',icon:ClipboardCheck,roles:['admin','hod','coordinator','teacher','faculty','cr'],element:u=><Activities user={u}/>},
  {path:'/progress',label:'Syllabus progress',icon:BookOpen,element:()=> <Progress/>},
  {path:'/subjects',label:'Subjects',icon:BookOpen,roles:['student','cr','faculty','teacher'],element:()=> <Curriculum/>},
  {path:'/performance',label:'Performance',icon:ChartNoAxesCombined,roles:[...leaders,'student'],element:u=><Performance user={u}/>},
  {path:'/announcements',label:'Announcements',icon:Megaphone,element:u=><Announcements user={u}/>},
];
const extra:Item[]=[
  {path:'/reports',label:'Reports',icon:Activity,roles:leaders,element:u=><Reports user={u}/> },
  {path:'/audit',label:'Audit log',icon:Shield,roles:['admin'],element:()=> <Audit/>},
  {path:'/notifications',label:'Notifications',icon:Bell,element:()=> <Notifications/>},
  {path:'/profile',label:'My profile',icon:UserRound,element:u=><Profile user={u}/>},
  {path:'/settings',label:'Settings',icon:Settings2,element:()=> <Settings/>},
];
const inRole=(item:Item,user:User)=>!item.roles||item.roles.includes(user.role);
const glyphs=[CalendarDays,BookOpen,Users,Building2];
function Overview({user}:{user:User}){
  const query=useData<RecordRow>('/overview');
  const notices=useData('/announcements');
  const stats=query.data?.stats;
  return <>
    <Heading eyebrow={roles[user.role]+' dashboard'} title="Overview" actions={<Link to="/timetable" className="button"><CalendarDays size={17}/> Open timetable</Link>}/>
    <section className="welcome"><div><div className="eyebrow">Academic workspace</div><h2>Welcome, {user.name.split(' ')[0]}.</h2><p>See what’s scheduled and keep track of academic activity.</p><Link to="/timetable" className="button welcome-button">View timetable <ChevronRight size={16}/></Link></div><Blueprint/></section>
    <State query={query}>
      <div className="metrics">{[['periods','Weekly periods'],['subjects','Scheduled subjects'],['students','Students in scope'],['sections','Sections in scope']].map(([key,label],i)=>{
        const Icon=glyphs[i];
        return <motion.article initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} transition={{delay:i*.04}} className="panel metric" key={key}><div className="metric-icon"><Icon size={19}/></div><span>{label}</span><strong>{stats?.[key]??0}</strong></motion.article>;
      })}</div>
      <div className="overview-grid">
        <section className="panel chart"><header><div><h2>Weekly teaching activity</h2><p>Published theory and laboratory periods</p></div><Badge value="Weekly"/></header>
          {stats?.periods?<div className="chart-area"><ResponsiveContainer width="100%" height="100%"><BarChart data={query.data?.distribution.filter((r:RecordRow)=>r.day<=5||r.theory||r.lab)} margin={{top:15,right:10,left:-19,bottom:0}}>
            <CartesianGrid vertical={false} stroke="#e5ebf2" strokeDasharray="4 4"/><XAxis dataKey="day" tickFormatter={d=>days[d-1].slice(0,3)} tickLine={false} axisLine={false} tick={{fill:'#64748b',fontSize:13}}/><YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'#64748b',fontSize:13}}/>
            <Tooltip labelFormatter={d=>days[Number(d)-1]} cursor={{fill:'#eef4fa'}}/><Bar dataKey="theory" name="Theory" fill="#315e91" radius={[5,5,0,0]} maxBarSize={36}/><Bar dataKey="lab" name="Laboratory" fill="#d98255" radius={[5,5,0,0]} maxBarSize={36}/>
          </BarChart></ResponsiveContainer><div className="legend"><span>Theory</span><span>Laboratory</span></div></div>:<Empty message="Teaching activity appears after a timetable is published."/>}
        </section>
        <section className="panel side-panel"><header><div><h2>Announcements</h2><p>Latest academic notices</p></div><Link to="/announcements" aria-label="All announcements" className="icon"><ChevronRight size={19}/></Link></header>
          <State query={notices}>{notices.data?.length?<div>{notices.data.slice(0,3).map(r=><article className="announcement" key={r.id}><div className="metric-icon"><Megaphone size={16}/></div><div><strong>{r.title}</strong><small>{r.created_at.slice(0,10)}</small><p>{r.body}</p></div></article>)}</div>:<Empty message="There are no announcements yet."/>}</State>
        </section>
      </div>
      <div className="overview-grid">
        <section className="panel side-panel"><header><div><h2>Scheduled classes</h2><p>First periods in the published weekly timetable</p></div><Link to="/timetable" className="icon" aria-label="View full timetable"><ChevronRight size={19}/></Link></header>
          {query.data?.sessions.length?query.data.sessions.map((r:RecordRow)=><div className="summary-row" key={r.id}><div><strong>{r.subject}</strong><small>{r.department} {r.semester}{r.section} · {r.room}</small></div><span>{days[r.day-1].slice(0,3)} {r.start_time.slice(0,5)}</span></div>):<Empty message="No published classes in your scope."/>}
        </section>
        <section className="panel side-panel"><header><div><h2>Department staffing</h2><p>Active faculty by department</p></div><Building2 size={20}/></header>
          {query.data?.departments.length?query.data.departments.map((r:RecordRow)=><div className="summary-row" key={r.code}><div><strong>{r.code}</strong><small>{r.name}</small></div><span>{r.faculty}</span></div>):<Empty message="No department records in your scope."/>}
        </section>
      </div>
    </State>
  </>;
}
function Missing({restricted=false}:{restricted?:boolean}){
  return <><Heading title={restricted?'Access restricted':'Page unavailable'}/><div className="panel article"><p>{restricted?'This page is outside your assigned role.':'We could not find that page in ACADORA.'}</p><Link className="button" to="/">Back to overview</Link></div></>;
}
function CatalogRoute({user}:{user:User}){const {resource}=useParams();return <Catalog key={resource} resource={resource??''} user={user}/>;}
function Workspace({user}:{user:User}){
  const {token,set}=useSession();
  const cache=useQueryClient(),location=useLocation(),navigate=useNavigate();
  const [mobile,setMobile]=useState(false),[search,setSearch]=useState(false),[keyword,setKeyword]=useState('');
  const notifications=useData('/notifications');
  const unread=notifications.data?.filter(n=>!n.read_at).length??0;
  useEffect(()=>{
    const socket=io(import.meta.env.VITE_SOCKET_URL||'http://localhost:4000',{auth:{token}});
    socket.on('notification',()=>{void cache.invalidateQueries();});
    return ()=>{socket.disconnect();};
  },[token,cache]);
  useEffect(()=>{
    function key(e:KeyboardEvent){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(true);}}
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[]);
  const navigation=[...core,...extra.filter(item=>item.path==='/reports')].filter(item=>inRole(item,user));
  const catalog=catalogLinks(user);
  const visible=[...navigation,...catalog,...extra.filter(item=>item.path!=='/reports'&&inRole(item,user))];
  const current=visible.find(item=>item.path===location.pathname);
  const logout=()=>{set(null);cache.clear();navigate('/login',{replace:true});};
  const links=(items:{path:string;label:string;icon?:LucideIcon}[])=>items.map(item=>{
    const Icon=item.icon??Building2;
    return <NavLink key={item.path} end={item.path==='/'} to={item.path} onClick={()=>setMobile(false)}><Icon size={17}/><span>{item.label}</span></NavLink>;
  });
  return <div className="shell">
    {mobile&&<button className="nav-backdrop" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside className={'sidebar '+(mobile?'shown':'')}><Brand/><nav aria-label="Main navigation"><div className="nav-group"><span>Workspace</span>{links(navigation)}</div>
      {(catalog.length>0||user.role==='admin')&&<details className="nav-group navigation-details" open={location.pathname.startsWith('/catalog/')||location.pathname==='/audit'?true:undefined}><summary>Administration <ChevronDown size={14}/></summary>{links([...catalog,...extra.filter(item=>item.path==='/audit'&&inRole(item,user))])}</details>}
    </nav><div className="sidebar-account"><span className="avatar">{user.name.split(' ').slice(0,2).map(n=>n[0]).join('')}</span><div><strong>{user.name}</strong><small>{roles[user.role]}</small></div></div></aside>
    <div className="workspace"><header className="topbar">
      <button className="icon menu-toggle" aria-label="Open navigation" onClick={()=>setMobile(true)}><Menu size={21}/></button>
      <div className="crumb"><Link to="/">Workspace</Link><ChevronRight size={14}/><strong>{current?.label??'Page'}</strong></div>
      <div className="top-actions">
        <button className="search-button" onClick={()=>{setKeyword('');setSearch(true);}}><Search size={17}/><span>Search pages</span><kbd>Ctrl K</kbd></button>
        <Link className="icon bell-link" to="/notifications" aria-label={'Notifications'+(unread?', '+unread+' unread':'')}><Bell size={20}/>{unread>0&&<i/>}</Link>
        <details className="profile-menu" key={location.pathname}><summary aria-label="Account menu"><span className="avatar">{user.name[0]}</span><ChevronDown size={15}/></summary><div><Link to="/profile"><UserRound size={16}/> My profile</Link><Link to="/settings"><Settings2 size={16}/> Settings</Link><button onClick={logout}><LogOut size={16}/> Sign out</button></div></details>
      </div>
    </header>
    <motion.main key={location.pathname} className="content" initial={{opacity:0,y:4}} animate={{opacity:1,y:0}}>
      <Routes>{[...core,...extra].map(item=><Route key={item.path} path={item.path} element={inRole(item,user)?item.element(user):<Missing restricted/>}/>)}
      <Route path="/catalog/:resource" element={<CatalogRoute user={user}/>}/><Route path="/unauthorized" element={<Missing restricted/>}/><Route path="/login" element={<Navigate to="/" replace/>}/><Route path="*" element={<Missing/>}/></Routes>
    </motion.main></div>
    {search&&<Modal title="Search workspace" close={()=>setSearch(false)}><div className="search-results"><input autoFocus aria-label="Search pages" placeholder="Find a workspace page…" value={keyword} onChange={e=>setKeyword(e.target.value)}/>
      {visible.filter(i=>i.label.toLowerCase().includes(keyword.toLowerCase())).map(i=><Link key={i.path} to={i.path} onClick={()=>{setSearch(false);setKeyword('');}}>{i.label}<ChevronRight size={16}/></Link>)}
      {!visible.some(i=>i.label.toLowerCase().includes(keyword.toLowerCase()))&&<Empty message="No pages match this search."/>}
    </div></Modal>}
  </div>;
}
function Protected(){
  const token=useSession(s=>s.token);
  const user=useData<User>('/auth/me',Boolean(token));
  if(!token)return <Navigate to="/login" replace/>;
  return <State query={user}>{user.data&&<Workspace user={user.data}/>}</State>;
}
function App(){return <QueryClientProvider client={client}><MotionConfig reducedMotion="user"><BrowserRouter><Routes><Route path="/login" element={<AuthPage/>}/><Route path="/forgot" element={<AuthPage key="forgot" mode="forgot"/>}/><Route path="/reset" element={<AuthPage key="reset" mode="reset"/>}/><Route path="*" element={<Protected/>}/></Routes></BrowserRouter><Toaster position="bottom-right"/></MotionConfig></QueryClientProvider>;}
createRoot(document.getElementById('root')!).render(<App/>);
