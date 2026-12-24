import axios from 'axios';
import {create} from 'zustand';
import {useQuery,useQueryClient,useMutation} from '@tanstack/react-query';
import toast from 'react-hot-toast';

export type Role='admin'|'hod'|'coordinator'|'teacher'|'faculty'|'cr'|'student';
export type User={id:number;name:string;email:string;role:Role;department_id:number|null;section_id:number|null;specialization:string|null;usn:string|null;date_of_birth:string|null;faculty_id:string|null;approved:boolean};
export type RecordRow=Record<string,any>;
export const roles:Record<Role,string>={admin:'Super Admin',hod:'Head of Department',coordinator:'Year Coordinator',teacher:'Class Teacher',faculty:'Faculty',cr:'Class Representative',student:'Student'};
type Session={token:string|null;set:(token:string|null)=>void};
export const useSession=create<Session>(set=>({token:sessionStorage.getItem('acadora-token'),set:token=>{
  if(token) sessionStorage.setItem('acadora-token',token);
  else sessionStorage.removeItem('acadora-token');
  set({token});
}}));
export const api=axios.create({baseURL:import.meta.env.VITE_API_BASE_URL||'http://localhost:4000/api',timeout:30000});
api.interceptors.request.use(config=>{
  const {token}=useSession.getState();
  if(token) config.headers.Authorization='Bearer '+token;
  return config;
});
api.interceptors.response.use(undefined,error=>{
  if(error.response?.status===401&&!error.config?.url?.endsWith('/login')) useSession.getState().set(null);
  return Promise.reject(error);
});
export function errorMessage(error:unknown){
  return axios.isAxiosError(error)?error.response?.data?.message??(error.response?'The request could not be completed.':'Cannot reach the ACADORA API. Check the backend connection.'):error instanceof Error?error.message:'The request could not be completed.';
}
export function useData<T=RecordRow[]>(path:string,enabled=true) {
  return useQuery({queryKey:[path],queryFn:async()=> (await api.get<T>(path)).data,enabled,retry:false});
}
export function useSave() {
  const client=useQueryClient();
  return useMutation({mutationFn:async({path,method='post',data}:{path:string;method?:string;data?:unknown})=>(await api.request({url:path,method,data})).data,onError:error=>{toast.error(errorMessage(error));},onSuccess:()=>{
    toast.success('Changes saved');
    void client.invalidateQueries();
  }});
}
export async function download(path:string,name:string){
  try{
    const response=await api.get(path,{responseType:'blob'});
    const url=URL.createObjectURL(response.data);
    const link=document.createElement('a');
    link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){toast.error(errorMessage(error));}
}
export const loginStudent=(v:Record<string,unknown>)=>api.post('/auth/login/student',v).then(r=>r.data);
export const loginFaculty=(v:Record<string,unknown>)=>api.post('/auth/login/faculty',v).then(r=>r.data);
export const loginAdmin=(v:Record<string,unknown>)=>api.post('/auth/login/admin',v).then(r=>r.data);
export const loginDepartments=()=>api.get('/login/departments').then(r=>r.data as {id:number;code:string;name:string}[]);
export const loginSections=(department_id:number)=>api.get('/login/sections',{params:{department_id}}).then(r=>r.data as {id:number;name:string;semester:number;year_id:number}[]);
export const loginSubjects=(department_id:number)=>api.get('/login/subjects',{params:{department_id}}).then(r=>r.data as {id:number;code:string;name:string;specialization:string}[]);
export const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
export const today=()=>new Date().toLocaleDateString('sv-SE');
