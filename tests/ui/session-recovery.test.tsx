// @vitest-environment happy-dom
import React from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {AppProvider,useApp} from '../../src/ui/context/AppContext.js';
import {CalendarScreen} from '../../src/ui/screens/CalendarScreen.js';

const workspace = {
  user:{id:'synthetic',studentId:'SYNTHETIC',name:'Synthetic',vtopConnected:true},
  events:[],changes:[],notifications:[],health:{},statusReports:{},
  dailySync:{available:true,enabled:false},
};
const credentials = {sessionId:'fixture',username:'SYNTHETIC',password:'fictional-password',captchaStr:'FIXTURE'};
const rejectedLogin = () => Response.json({success:false,error:'INVALID_CREDENTIALS',message:'Rejected'},{status:401});

function deferred<T>() {
  let resolve!:(value:T)=>void;
  const promise = new Promise<T>(done=>{resolve=done;});
  return {promise,resolve};
}

function Probe() {
  const app = useApp();
  const [login,setLogin] = React.useState('idle');
  return <>
    <span data-testid="auth">{String(app.isAuthenticated)}</span>
    <span data-testid="login">{login}</span>
    <span data-testid="syncing">{String(app.syncInProgress)}</span>
    <span data-testid="group">{app.academicCalendarGroupId}</span>
    <span data-testid="group-loading">{String(app.loadingAcademicGroup)}</span>
    <span role="status">{app.feedbackMessage?.text}</span>
    <button onClick={()=>{setLogin('pending');void app.loginVtop(credentials).then(result=>setLogin(result.success?'ok':'failed'));}}>Login</button>
    <button onClick={()=>void app.syncSource('lms')}>Start sync</button>
    <button onClick={()=>void app.refreshData()}>Refresh</button>
    <button onClick={()=>app.navigateTo('courses')}>Open courses</button>
    <button onClick={()=>void app.selectAcademicCalendarGroup('ALL02')}>Pick flexible</button>
  </>;
}
const text = (id:string) => screen.getByTestId(id).textContent;
const signedIn = () => waitFor(()=>expect(text('auth')).toBe('true'));

beforeEach(()=>{localStorage.clear();window.scrollTo=vi.fn();});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();});

describe('Going back',()=>{
  it('remembers where the page was left and that it was opened inside CATlas',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json(workspace)));
    window.history.replaceState(null,'','/');
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    const replace=vi.spyOn(window.history,'replaceState'),push=vi.spyOn(window.history,'pushState');
    Object.defineProperty(window,'scrollY',{configurable:true,value:640});
    fireEvent.click(screen.getByText('Open courses'));
    Reflect.deleteProperty(window,'scrollY');
    expect(replace).toHaveBeenCalledWith({y:640},'');
    expect(push).toHaveBeenCalledWith({inApp:true},'','/courses');
    window.history.replaceState(null,'','/');
  });
});

describe('VTOP stays signed in while CATlas is open',()=>{
  afterEach(()=>{vi.useRealTimers();Reflect.deleteProperty(document,'hidden');});
  it('keeps VTOP awake from a hidden tab, and stops a working day after the student last looked',async()=>{
    let visits = 0;
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/v1/vtop-keepalive') { visits++; return Response.json({success:true,alive:true}); }
      return Response.json({...workspace,statusReports:{vtop:{source:'vtop',isConfigured:true,status:'live_synced'}}});
    }));
    vi.useFakeTimers({shouldAdvanceTime:true});
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    await vi.advanceTimersByTimeAsync(60*60_000);
    expect(visits).toBeGreaterThanOrEqual(11);
    await vi.advanceTimersByTimeAsync(7.2*60*60_000);
    const working = visits;
    await vi.advanceTimersByTimeAsync(2*60*60_000);
    expect(visits).toBe(working);
  });
});

describe('Work in progress survives a VTOP sign-in attempt',()=>{
  it('keeps following a queued sync after a rejected sign-in',async()=>{
    const job = {id:'job',source:'lms',status:'running'};
    let polls = 0;
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/v1/login') return rejectedLogin();
      if (path==='/api/v1/sync/job') return Response.json({job:{...job,status:++polls===1?'running':'succeeded'}});
      return Response.json(polls>1 ? workspace : {...workspace,syncJob:job});
    }));
    render(<AppProvider><Probe/></AppProvider>);
    await waitFor(()=>expect(polls).toBe(1));
    fireEvent.click(screen.getByText('Login'));
    await waitFor(()=>expect(text('login')).toBe('failed'));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toBe('Synced.'),{timeout:4500});
  });

  it('releases the sync button when a request outlives a rejected sign-in',async()=>{
    const sync = deferred<Response>();
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/v1/login') return rejectedLogin();
      if (path==='/api/v1/sync') return sync.promise;
      return Response.json(workspace);
    }));
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    fireEvent.click(screen.getByText('Start sync'));
    expect(text('syncing')).toBe('true');
    fireEvent.click(screen.getByText('Login'));
    await waitFor(()=>expect(text('login')).toBe('failed'));
    await act(async()=>sync.resolve(Response.json({success:true})));
    await waitFor(()=>expect(text('syncing')).toBe('false'));
  });

  it('does not let a refresh with the replaced session cancel a sign-in',async()=>{
    const login = deferred<Response>();
    let replaced = false;
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/v1/login') {
        replaced = true;
        const response = await login.promise;
        replaced = false;
        return response;
      }
      return replaced ? Response.json({error:'AUTH_REQUIRED'},{status:401}) : Response.json(workspace);
    }));
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    fireEvent.click(screen.getByText('Login'));
    await act(async()=>{fireEvent.click(screen.getByText('Refresh'));});
    await act(async()=>login.resolve(Response.json({success:true,user:workspace.user})));
    await waitFor(()=>expect(text('login')).toBe('ok'));
    expect(text('auth')).toBe('true');
  });
});

describe('Background work after signing in again',()=>{
  it('keeps refreshing class groups for the same account',async()=>{
    window.history.replaceState(null,'','/calendar');
    let classrooms = 0;
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/classrooms') {classrooms++;return Response.json({rooms:[],personalEvents:[]});}
      if (path==='/api/v1/login') return Response.json({success:true,user:workspace.user});
      return Response.json(workspace);
    }));
    try {
      render(<AppProvider><Probe/></AppProvider>);
      await waitFor(()=>expect(classrooms).toBe(1));
      fireEvent.click(screen.getByText('Login'));
      await waitFor(()=>expect(text('login')).toBe('ok'));
      await waitFor(()=>expect(classrooms).toBe(2));
    } finally {
      window.history.replaceState(null,'','/');
    }
  });
});

describe('Academic calendar group',()=>{
  it('shows the group that VTOP returned when it differs from the request',async()=>{
    const entry = {id:'summer',date:'2026-06-15',title:'Summer',type:'other',category:'General',semesterId:'CH20262707',classGroupId:'ALL'};
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>path==='/api/v1/academic-calendar'
      ? Response.json({success:true,classGroupId:'ALL',entries:[entry],byGroup:{ALL:[entry]}})
      : Response.json(workspace)));
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    fireEvent.click(screen.getByText('Pick flexible'));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('did not return that calendar'));
    expect(text('group')).toBe('ALL');
  });

  it('keeps the chosen group after a workspace refresh',async()=>{
    const entry = {id:'flexible',date:'2026-12-15',title:'Flexible',type:'other',category:'General',semesterId:'CH20262705',classGroupId:'ALL02'};
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({
      ...workspace,academicCalendarGroupId:'ALL',academicCalendarByGroup:{ALL02:[entry]},
    })));
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    expect(text('group')).toBe('ALL');
    fireEvent.click(screen.getByText('Pick flexible'));
    await waitFor(()=>expect(text('group')).toBe('ALL02'));
    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.filter(([path])=>path==='/api/v1/workspace')).toHaveLength(2));
    await act(async()=>{});
    expect(text('group')).toBe('ALL02');
  });

  it('clears the loading state when a sign-in replaces the session',async()=>{
    vi.stubGlobal('fetch',vi.fn((path:string)=>{
      if (path==='/api/v1/academic-calendar') return new Promise<Response>(()=>{});
      if (path==='/api/v1/login') return Promise.resolve(Response.json({success:true,user:workspace.user}));
      return Promise.resolve(Response.json(workspace));
    }));
    render(<AppProvider><Probe/></AppProvider>);
    await signedIn();
    fireEvent.click(screen.getByText('Pick flexible'));
    expect(text('group-loading')).toBe('ALL02');
    fireEvent.click(screen.getByText('Login'));
    await waitFor(()=>expect(text('login')).toBe('ok'));
    expect(text('group-loading')).toBe('null');
  });

  it('asks VTOP once, not in a loop, when the calendar cannot be loaded',async()=>{
    let loads = 0;
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
      if (path==='/api/v1/academic-calendar') {
        loads++;
        // Without latency React merges the loading state changes into one render, which hides a loop.
        await new Promise(resolve=>setTimeout(resolve,20));
        return Response.json({success:false,message:'Unavailable'},{status:502});
      }
      if (path==='/api/classrooms') return Response.json({rooms:[],personalEvents:[]});
      return Response.json({...workspace,statusReports:{vtop:{status:'live_synced',isConfigured:true}}});
    }));
    render(<AppProvider><Probe/><CalendarScreen onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(()=>expect(loads).toBeGreaterThan(0));
    // waitFor lets React render on its own schedule. Inside act() the renders that repeat the request are held back.
    await expect(waitFor(()=>expect(loads).toBeGreaterThan(1),{timeout:500})).rejects.toThrow();
  });
});
