// @vitest-environment happy-dom
import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {act,render,screen,fireEvent,cleanup,waitFor,within} from '@testing-library/react';
import {CalendarScreen} from '../../src/ui/screens/CalendarScreen.js';
import {DashboardScreen} from '../../src/ui/screens/DashboardScreen.js';
import {ExamsScreen} from '../../src/ui/screens/ExamsScreen.js';
import {UpdatesScreen} from '../../src/ui/screens/UpdatesScreen.js';
import {CourseDetailScreen} from '../../src/ui/screens/CoursesScreen.js';
import {DeadlinesScreen} from '../../src/ui/screens/DeadlinesScreen.js';
import {RoomsScreen} from '../../src/ui/screens/RoomsScreen.js';
import {SourcesScreen} from '../../src/ui/screens/SourcesScreen.js';
import {SettingsScreen} from '../../src/ui/screens/SettingsScreen.js';
import {VtopConnectModal} from '../../src/ui/components/VtopConnectModal.js';
import {PasswordInput} from '../../src/ui/components/PasswordInput.js';
import {SyncButton} from '../../src/ui/components/SyncButton.js';
import {ExamDetailScreen} from '../../src/ui/screens/ExamDetailScreen.js';
import {AppProvider,useApp} from '../../src/ui/context/AppContext.js';
import {App} from '../../src/ui/App.js';
import {TUTORIAL_KEY} from '../../src/ui/components/AppTutorial.js';
import {DEFAULT_CALENDAR_GROUPS} from '../../src/ui/types.js';
import {CredentialVault} from '../../src/vault/credentialVault.js';
import {offlineScheduleKey} from '../../src/ui/offlineSchedule.js';

const state=vi.hoisted(()=>({mockApp:null as any}));
vi.mock('../../src/ui/context/AppContext.js',async(importOriginal)=>{
  const actual=await importOriginal<typeof import('../../src/ui/context/AppContext.js')>();
  return {...actual,useApp:()=>state.mockApp || actual.useApp()};
});
const exam=(id:string,date?:string)=>({id,origin:'vtop',sourceEventId:id,ownerUserId:'SYNTHETIC',kind:'cat',title:'Synthetic CAT1',courseCode:'TEST1001',classId:'CH0001',startsOn:date,startsAt:date?'14:00':undefined,status:'scheduled',provenance:'official',currentVersion:1,materialHash:'synthetic',timezone:'Asia/Kolkata',lastVerifiedAt:'2026-11-21T00:00:00Z',createdAt:'2026-11-21T00:00:00Z'});
beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-21T05:00:00Z'));
  state.mockApp={events:[exam('dated','2026-12-12'),exam('undated')],rooms:[],changes:[],health:{},navigateTo:vi.fn(),currentUser:{vtopConnected:true},sourceReports:{vtop:{status:'live_synced',itemsDetected:2}}};
  window.scrollTo=vi.fn();
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();state.mockApp=null;});

describe('Live-data UI regressions (fictional academic records only)',()=>{
  it('asks the browser for a saved password on demand and offers to save it only after successful sign-in',async()=>{
    class FakePasswordCredential {
      readonly type='password';
      readonly id:string;
      readonly password:string;
      constructor(data:{id:string;password:string}) { this.id=data.id; this.password=data.password; }
    }
    const saved=new FakePasswordCredential({id:'SYNTHETIC',password:'synthetic password'});
    const get=vi.fn(async(options?:{mediation?:string})=>options?.mediation==='required'?saved:null);
    const store=vi.fn().mockResolvedValue(undefined);
    const prior=Object.getOwnPropertyDescriptor(navigator,'credentials');
    vi.stubGlobal('PasswordCredential',FakePasswordCredential);
    Object.defineProperty(navigator,'credentials',{configurable:true,value:{get,store}});
    const login=vi.fn().mockResolvedValueOnce({success:false,message:'Sign-in failed'}).mockResolvedValueOnce({success:true});
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    try {
      render(<VtopConnectModal isOpen onOtherWays={vi.fn()} onClose={vi.fn()}/>);
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      expect(get).toHaveBeenCalledExactlyOnceWith({password:true,mediation:'silent'});
      for (let attempt=1;attempt<=2;attempt++) {
        fireEvent.click(screen.getByRole('button',{name:'Use saved password'}));
        await screen.findByText('Saved sign-in filled. Complete the VTOP check to continue.');
        expect(get).toHaveBeenLastCalledWith({password:true,mediation:'required'});
        expect(login).toHaveBeenCalledTimes(attempt-1);
        fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
        fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
        await waitFor(()=>expect(login).toHaveBeenCalledTimes(attempt));
        if (attempt===1) {
          await screen.findByText('Sign-in failed');
          await screen.findByRole('img',{name:'VTOP CAPTCHA'});
          expect(store).not.toHaveBeenCalled();
        }
      }
      expect(login).toHaveBeenLastCalledWith({sessionId:'synthetic-attempt',username:saved.id,password:saved.password,captchaStr:'SIM123'});
      await waitFor(()=>expect(store).toHaveBeenCalledExactlyOnceWith(saved));
    } finally {
      if (prior) Object.defineProperty(navigator,'credentials',prior);
      else Reflect.deleteProperty(navigator,'credentials');
    }
  });
  it('enables password-manager autofill immediately and submits values filled by the browser',async()=>{
    const login=vi.fn().mockResolvedValue({success:true});
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    const onClose=vi.fn();
    render(<VtopConnectModal isOpen onOtherWays={vi.fn()} onClose={onClose}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    const username=screen.getByLabelText<HTMLInputElement>('VTOP username');
    const password=screen.getByLabelText<HTMLInputElement>('Password');
    expect(screen.queryByRole('checkbox',{name:/password-manager autofill/})).toBeNull();
    expect(password.form?.getAttribute('autocomplete')).toBe('on');
    expect(username.getAttribute('autocomplete')).toBe('username');
    expect(password.getAttribute('autocomplete')).toBe('current-password');
    username.value='SYNTHETIC';
    password.value='synthetic password';
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
    fireEvent.submit(password.form!);
    expect(login).toHaveBeenCalledWith({sessionId:'synthetic-attempt',username:'SYNTHETIC',password:'synthetic password',captchaStr:'SIM123'});
    await waitFor(()=>expect(onClose).toHaveBeenCalledOnce());
  });
  it('shows verified exam sync time on the calendar and offers reconnection if VTOP expires',()=>{
    const lastSuccessfulSyncAt = '2026-11-21T04:00:00Z';
    state.mockApp.sourceReports.vtop = {status:'auth_required',lastSuccessfulSyncAt};
    const reconnect=vi.fn();
    render(<CalendarScreen onReconnectVtop={reconnect}/>);
    const status = screen.getByText(/VTOP signed you out\./).closest('[role=status]');
    expect(status?.querySelector('time')?.getAttribute('datetime')).toBe(lastSuccessfulSyncAt);
    expect(screen.getByText(/VTOP signed you out\./)).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Sign in to VTOP'}));
    expect(reconnect).toHaveBeenCalledOnce();
    expect(state.mockApp.navigateTo).not.toHaveBeenCalled();
  });

  it('shows reassuring CAPTCHA copy on the calendar when lastErrorCode is AUTH_EXPIRED or SESSION_UNVERIFIED',()=>{
    state.mockApp.sourceReports.vtop = {status:'degraded',isConfigured:true,lastErrorCode:'SESSION_UNVERIFIED',lastErrorMessage:'Session unverified'};
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    expect(screen.getByText(/VTOP signed you out\./)).toBeDefined();
    expect(screen.queryByText(/Latest sync failed\./)).toBeNull();
  });

  it('keeps exam details factual when a revision only adds seating',()=>{
    state.mockApp.selectedEventId='dated';
    state.mockApp.events=[{...exam('dated','2026-12-12'),currentVersion:2,startsAt:undefined,seatNo:'B12'}];
    state.mockApp.changes=[{eventId:'dated',fieldName:'seatNo',oldValue:'',newValue:'B12'}];
    render(<ExamDetailScreen/>);
    expect(screen.getByRole('heading',{name:'CAT 1',level:1})).toBeDefined();
    expect(screen.getByRole('region',{name:'Changes'}).textContent).toContain('B12');
    expect(screen.queryByText('Rescheduled',{exact:true})).toBeNull();
    expect(screen.queryByText(/Desk seat updated|24-Hour Prior Alert/)).toBeNull();
  });

  it('requires an explicit semester when VTOP reports multiple options',()=>{
    state.mockApp.sourceReports.vtop={status:'degraded',semesters:[{id:'CH20262701',label:'Winter'},{id:'CH20262702',label:'Fall'}]};
    state.mockApp.syncSource=vi.fn();
    render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    const select=screen.getByRole('combobox',{name:'Semester'}) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]?.textContent).toBe('Choose a semester to sync');
    fireEvent.change(select,{target:{value:'CH20262701'}});
    expect(state.mockApp.syncSource).toHaveBeenCalledWith('vtop','CH20262701');
  });

  it('links a confirmed course to its portal page even without assessments',()=>{
    state.mockApp.events=[];
    state.mockApp.timetable={semesterId:'CH20262701',savedAt:'2026-11-21T00:00:00Z',registrations:[{courseCode:'TEST1001',courseTitle:'Synthetic Course',faculty:'Iris Example',classId:'CH0001',semesterId:'CH20262701'}]};
    state.mockApp.sourceReports.lms={status:'live_synced',matchedCourses:[{courseCode:'TEST1001',courseTitle:'Synthetic Course',faculty:'Iris Example',classId:'CH0001',url:'https://lms.vit.ac.in/course/view.php?id=7'}]};
    state.mockApp.selectedCourseCode='TEST1001';
    render(<CourseDetailScreen/>);
    expect(screen.getByRole('heading',{name:'Synthetic Course',level:1})).toBeDefined();
    expect(document.body.textContent).toContain('Iris Example');
    expect(screen.getByRole('link',{name:'Open in LMS'}).getAttribute('href')).toBe('https://lms.vit.ac.in/course/view.php?id=7');
    expect(screen.queryByRole('link',{name:'Open in VITOL'})).toBeNull();
  });

  it('shows clean empty-state copy when LMS and VITOL report empty course availability',()=>{
    state.mockApp.events=[];
    state.mockApp.sourceReports.lms={status:'live_synced',isConfigured:true,lastSuccessfulSyncAt:'2026-11-21T00:00:00Z',courseAvailability:'empty',matchedCourses:[]};
    state.mockApp.sourceReports.vitol={status:'live_synced',isConfigured:true,courseAvailability:'empty',matchedCourses:[]};
    const view=render(<DeadlinesScreen source="lms"/>);
    expect(screen.getByRole('region',{name:'Upcoming assignments'}).textContent).toContain("You're free. No assignments due.");
    view.rerender(<DeadlinesScreen source="vitol"/>);
    expect(screen.getByRole('region',{name:'Upcoming quizzes'}).textContent).toContain('Nothing here right now.');
  });
  it('opens one class group form at a time and submits its input', async () => {
    const classroomAction = vi.fn().mockResolvedValue({roomId:'fake-room'});
    state.mockApp.classroomAction = classroomAction;
    render(<RoomsScreen/>);

    expect(screen.queryByLabelText('Invite link or code')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Create group'}));
    const create = screen.getByRole('dialog',{name:'Create a class group'});
    expect(screen.getByLabelText('Class group name')).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Close dialog'}));
    expect(create.isConnected).toBe(false);

    fireEvent.click(screen.getByRole('button',{name:'Join group'}));
    const join = screen.getByRole('dialog',{name:'Join a class group'});
    expect(screen.queryByLabelText('Class group name')).toBeNull();
    fireEvent.change(screen.getByLabelText('Invite link or code'),{target:{value:'https://example.test/?join=fixture-invite'}});
    fireEvent.submit(join.querySelector('form')!);
    await waitFor(()=>expect(classroomAction).toHaveBeenCalledWith({type:'join',token:'fixture-invite'}));
    await waitFor(()=>expect(state.mockApp.navigateTo).toHaveBeenCalledWith('room-detail',{roomId:'fake-room'}));
  });


  it('syncs every portal with one press and offers each one in the details',()=>{
    state.mockApp.syncSource=vi.fn().mockResolvedValue(undefined);render(<SyncButton onReconnectVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenLastCalledWith('all');
    expect(screen.queryByRole('dialog')).toBeNull();
    for(const [label,source] of [['VTOP','vtop'],['VITOL','vitol'],['LMS','lms']]){
      fireEvent.click(screen.getByRole('button',{name:'Sync details'}));
      fireEvent.click(within(screen.getByRole('dialog',{name:'Sync'})).getByRole('button',{name:`Sync ${label}`}));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.mockApp.syncSource).toHaveBeenLastCalledWith(source);
    }
  });
  it('opens in-app reconnection immediately when clicking Sync with an expired VTOP session',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required'};
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<SyncButton onReconnectVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    expect(reconnect).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
  });
  it('uses source sync buttons after VTOP login without separate LMS or VITOL credential forms',()=>{
    state.mockApp.sourceReports.lms={status:'connected',isConfigured:true};state.mockApp.sourceReports.vitol={status:'connected',isConfigured:true};
    state.mockApp.syncSource=vi.fn();render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync LMS'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('lms');
    fireEvent.click(screen.getByRole('button',{name:'Sync VITOL'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('vitol');
    expect(screen.getAllByText('Ready to sync')).toHaveLength(2);expect(document.querySelector('input[type="password"]')).toBeNull();expect(screen.queryByText('Configure Moodle Token')).toBeNull();
  });
  it.each([['SOMEONE-ELSE',0],['synthetic',1]] as const)('with Remember unticked, removes a saved VTOP sign-in only from its own student (%s)',async(savedName,removals)=>{
    vi.spyOn(CredentialVault.prototype,'status').mockResolvedValue({state:'open',pin:false,saved:{vtop:{username:savedName}}} as never);
    vi.spyOn(CredentialVault.prototype,'read').mockResolvedValue(undefined);
    const remove=vi.spyOn(CredentialVault.prototype,'remove').mockResolvedValue(undefined as never);
    const onClose=vi.fn();
    state.mockApp.loginVtop=vi.fn().mockResolvedValue({success:true});
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    render(<VtopConnectModal isOpen onOtherWays={vi.fn()} onClose={onClose}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    const form=screen.getByLabelText('CAPTCHA characters').closest('form')!;
    fireEvent.change(form.querySelector('input[autocomplete="username"]')!,{target:{value:'SYNTHETIC'}});
    fireEvent.change(form.querySelector('input[type="password"]')!,{target:{value:'synthetic password'}});
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
    const keep=screen.getByRole('checkbox') as HTMLInputElement;
    if(keep.checked)fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
    await waitFor(()=>expect(onClose).toHaveBeenCalled());
    expect(remove).toHaveBeenCalledTimes(removals);
  });
  it('offers a sync for a signed-out LMS while VTOP is not connected, so a saved sign-in is used',()=>{
    state.mockApp.sourceReports={vtop:{status:'not_configured'},lms:{status:'auth_required',isConfigured:false}};
    state.mockApp.syncSource=vi.fn();
    const view=render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync LMS'}));
    expect(state.mockApp.syncSource).toHaveBeenLastCalledWith('lms');
    view.unmount();
    const reconnect=vi.fn();
    render(<SyncButton onReconnectVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenLastCalledWith('all');
    expect(reconnect).not.toHaveBeenCalled();
  });
  it('allows retry with the stored VTOP session after an inconclusive check',()=>{
    state.mockApp.sourceReports.vtop={status:'degraded',isConfigured:true,lastErrorCode:'SESSION_UNVERIFIED'};
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<SourcesScreen onOpenVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync VTOP',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenCalledWith('vtop');
    expect(reconnect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Sign in to VTOP',exact:true}));
    expect(reconnect).toHaveBeenCalledOnce();
  });
  it('shows the current portal failure even when published credentials were verified earlier',()=>{
    state.mockApp.sourceReports.lms={status:'degraded',isConfigured:true,credentialsVerified:true,lastErrorCode:'ACCESS_DENIED'};
    render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    expect(screen.getByText('Access denied')).toBeTruthy();
    expect(screen.queryByText('LMS connected.')).toBeNull();
  });
  it('uses one VTOP action in Sources, opening sign-in only when the session needs reconnecting',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required',semesters:[{id:'term',label:'Current term'}],semesterId:'term'};
    state.mockApp.syncSource=vi.fn();
    const openVtop=vi.fn();
    const view=render(<SourcesScreen onOpenVtop={openVtop}/>);
    expect(screen.getByText('Signed out')).toBeDefined();
    expect(screen.getByText('VTOP signed you out.')).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Sign in to VTOP',exact:true}));
    expect(openVtop).toHaveBeenCalledOnce();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
    expect(screen.queryByRole('button',{name:'Sync VTOP',exact:true})).toBeNull();
    expect((screen.getByRole('combobox',{name:'Semester'}) as HTMLSelectElement).disabled).toBe(true);
    state.mockApp.sourceReports.vtop={status:'connected',isConfigured:true};
    view.rerender(<SourcesScreen onOpenVtop={openVtop}/>);
    expect(screen.queryByRole('button',{name:/^(Sign in to VTOP|(Re)?connect VTOP)$/i})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Sync VTOP',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenCalledExactlyOnceWith('vtop');
    expect(openVtop).toHaveBeenCalledOnce();
  });
  it('toggles password visibility with an accessible eye button without submitting',()=>{
    const submit=vi.fn();render(<form onSubmit={submit}><PasswordInput aria-label="Synthetic password" value="synthetic" onChange={()=>{}}/></form>);
    expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button',{name:'Show password'}));expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('text');
    fireEvent.click(screen.getByRole('button',{name:'Hide password'}));expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('password');expect(submit).not.toHaveBeenCalled();
  });
  it('renders personal LMS deadlines on their India date with the published clock time',()=>{
    const submissionUrl='https://lms.vit.ac.in/mod/assign/view.php?id=50&action=editsubmission';
    state.mockApp.events=[{...exam('lms'),origin:'lms',kind:'da',title:'Fictional DA',dueAt:'2026-12-12T20:00:00Z',submissionUrl}];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(screen.getByText('13 December 2026')).toBeDefined();expect(screen.getByText('Fictional DA')).toBeDefined();
    expect(screen.getByRole('link',{name:'Fictional DA'}).getAttribute('href')).toBe(submissionUrl);
    expect(screen.getByText('1:30 am')).toBeDefined();expect(screen.queryByText('Time not published')).toBeNull();
  });
  it('puts a quiz on the day it closes, not the day it opened',()=>{
    state.mockApp.events=[{...exam('quiz'),origin:'vitol',kind:'quiz',title:'Fictional quiz',startsOn:'2026-12-10',startsAt:'09:00',dueAt:'2026-12-12T10:00:00Z'}];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(screen.getByText('12 December 2026')).toBeDefined();expect(screen.getByText('3:30 pm')).toBeDefined();
  });
  it('renders VITOL records in the dashboard without inventing an opening time',()=>{
    state.mockApp.events=[{...exam('quiz'),origin:'vitol',kind:'quiz',title:'Fictional quiz closes',dueAt:'2026-12-12T10:00:00Z'}];
    render(<DashboardScreen/>);
    const ahead=screen.getByRole('region',{name:'Next up'});
    expect(ahead.textContent).toContain('Fictional quiz closes');
    expect(ahead.textContent).toContain('3:30 pm');
    expect(ahead.textContent).not.toContain('Opens');
  });
  it('opens the exact VITOL quiz from Quizzes, Calendar, and Updates', () => {
    const url = 'https://vitolcc1.vit.ac.in/mod/quiz/view.php?id=31';
    state.mockApp.events = [{...exam('quiz'), origin: 'vitol', kind: 'quiz',
      title: 'Fictional quiz', dueAt: '2026-12-12T10:00:00Z', submissionUrl: url}];
    state.mockApp.notifications = [{id: 'notice', eventId: 'quiz', notificationType: 'new_event',
      isRead: true, createdAt: '2026-11-21T05:00:00Z', title: 'New quiz'}];
    const page = render(<DeadlinesScreen source="vitol"/>);
    expect(screen.getByRole('link', {name: 'Fictional quiz opens VITOL'}).getAttribute('href')).toBe(url);
    page.rerender(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Agenda', exact: true}));
    expect(screen.getByRole('link', {name: 'Fictional quiz'}).getAttribute('href')).toBe(url);
    page.rerender(<UpdatesScreen/>);
    fireEvent.click(screen.getByRole('button', {name: 'History'}));
    expect(screen.getByRole('link', {name: 'Open quiz'}).getAttribute('href')).toBe(url);
  });
  it('renders actual upcoming dates and hides undated placeholders',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(screen.getByText('12 December 2026')).toBeDefined();
    expect(document.querySelectorAll('[data-event-id]').length).toBe(1);
    expect(document.querySelector('[data-event-id="undated"]')).toBeNull();
  });
  it('agenda includes upcoming and past exams',()=>{
    state.mockApp.events=[exam('one','2026-09-01'),exam('two','2026-10-25'),exam('three','2026-12-12')];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(document.querySelectorAll('[data-event-id]').length).toBe(3);
    expect(screen.getByText('1 September 2026')).toBeDefined();
  });
  it('month navigation changes the displayed month',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Next month'}));
    expect(screen.getByRole('heading',{name:'December 2026'})).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Previous month'}));
    expect(screen.getByRole('heading',{name:'November 2026'})).toBeDefined();
  });
  it('keeps calendar exam rows actionable without tickets and moves by a week',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Next month'}));
    fireEvent.click(screen.getByRole('button',{name:'Inspect 2026-12-12, 1 event, Exam day'}));
    const row = document.querySelector('[data-event-id="dated"]');
    expect(row?.tagName).toBe('LI');
    expect(row?.hasAttribute('data-density')).toBe(false);
    fireEvent.click(screen.getByRole('link',{name:'Details & seating'}));
    expect(state.mockApp.navigateTo).toHaveBeenCalledWith('exam-detail',{eventId:'dated'});
    fireEvent.click(screen.getByRole('button',{name:'Week',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Next week'}));
    expect(screen.getByRole('button',{name:'Inspect 2026-12-19'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading',{name:'December 2026'})).toBeDefined();
  });
  it('does not label a failed sync as an unpublished timetable',()=>{
    state.mockApp.events=[];state.mockApp.sourceReports.vtop.status='degraded';
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<CalendarScreen onReconnectVtop={reconnect}/>);
    expect(screen.getByText('No verified exam schedule yet.')).toBeDefined();
    expect(screen.queryByText(/VTOP verified: no examinations published/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Retry VTOP sync'}));
    expect(state.mockApp.syncSource).toHaveBeenCalledExactlyOnceWith('vtop');
    expect(reconnect).not.toHaveBeenCalled();
  });
  it('puts finished exams in a separate past section rather than the upcoming list',()=>{
    state.mockApp.events=[exam('past','2026-11-20'),exam('future','2026-11-25')];
    render(<ExamsScreen/>);
    const pastSection=screen.getByRole('region',{name:'Past exams'});
    expect(pastSection.querySelector('[data-event-id="past"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="future"]')).toBeNull();
    expect(screen.getByRole('region',{name:'Upcoming exams'}).querySelector('[data-event-id="future"]')).not.toBeNull();
  });
  it('hides exams older than 1 calendar month by default and reveals all past exams with category filters on toggle',()=>{
    state.mockApp.events=[
      exam('recent-boundary','2026-10-21'),
      {...exam('stale-past','2026-10-20'),kind:'fat',title:'Synthetic FAT'},
      exam('future','2026-11-25'),
    ];
    render(<ExamsScreen/>);
    const pastSection=screen.getByRole('region',{name:'Past exams'});
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();

    fireEvent.click(within(pastSection).getByRole('button',{name:'Show all 2'}));
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).not.toBeNull();
    const filterGroup=within(pastSection).getByRole('group',{name:'Filter past exams'});
    const fatBtn=within(filterGroup).getByRole('button',{name:'FAT'});
    const cat1Btn=within(filterGroup).getByRole('button',{name:'CAT 1'});
    expect(within(filterGroup).getByRole('button',{name:'All'})).toBeDefined();

    fireEvent.click(fatBtn);
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).toBeNull();

    fireEvent.click(cat1Btn);
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();

    fireEvent.click(within(pastSection).getByRole('button',{name:'Show the past month'}));
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();
  });
  it('keeps loading without a click until VTOP shows its CAPTCHA, and preserves Sync All',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/');
    try {
      const fetchCaptcha=vi.fn()
        .mockResolvedValueOnce(Response.json({success:false,error:'VTOP_INTERACTIVE_CHALLENGE'},{status:502}))
        .mockResolvedValueOnce(Response.json({success:false,error:'VTOP_INTERACTIVE_CHALLENGE'},{status:502}))
        .mockResolvedValueOnce(Response.json({success:true,sessionId:'synthetic',captchaImage:'data:image/png;base64,c3ludGhldGlj'}));
      let loginBody: { syncAll?: boolean } | undefined;
      vi.stubGlobal('fetch',vi.fn(async(path:string, options?:RequestInit)=>{
        if (path==='/api/v1/login/challenge') return fetchCaptcha();
        if (path==='/api/v1/login') {
          loginBody = JSON.parse(String(options?.body ?? '{}'));
          return Response.json({success:true,user:emptyWorkspace.user});
        }
        return Response.json({error:'AUTH_REQUIRED'},{status:401});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Sign in with VTOP'}));
      const dialog=await screen.findByRole('dialog',{name:'Sign in with VTOP'});
      expect((await within(dialog).findByText('Loading CAPTCHA…')).getAttribute('role')).toBe('status');
      await waitFor(()=>expect(fetchCaptcha).toHaveBeenCalledTimes(2),{timeout:3000});
      expect(within(dialog).getByText('Loading CAPTCHA…')).toBeDefined();
      expect(screen.queryByRole('button',{name:'Try again'})).toBeNull();
      await screen.findByRole('img',{name:'VTOP CAPTCHA'},{timeout:3000});
      expect(fetchCaptcha).toHaveBeenCalledTimes(3);
      expect(screen.getByRole('dialog',{name:'Sign in with VTOP'})).toBeDefined();
      expect(screen.queryByText(/reCAPTCHA/)).toBeNull();
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      await waitFor(()=>expect(loginBody?.syncAll).toBe(true));
    } finally {
      window.history.replaceState(null,'','/');
    }
  });
  it('opens the VTOP sign-in when a phone that only reads synced data presses Sync, and syncs LMS without VTOP on request',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard');
    const syncs:unknown[]=[];
    let challenges=0;
    vi.useFakeTimers({shouldAdvanceTime:true});
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string,options?:RequestInit)=>{
        if (path==='/api/v1/login/challenge' && ++challenges) return Response.json({success:false,error:'VTOP_INTERACTIVE_CHALLENGE'},{status:502});
        if (path==='/api/v1/sync') {
          syncs.push(JSON.parse(String(options?.body)));
          return Response.json({success:false,error:'NO_DIRECT_CONNECTION',message:'Sign in to VTOP to sync on this device.'},{status:409});
        }
        return Response.json({...emptyWorkspace,statusReports:{
          vtop:{status:'live_synced',isConfigured:true,connectionMethod:'companion',lastSuccessfulSyncAt:new Date().toISOString()},
          lms:{status:'live_synced',isConfigured:true},
        }});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Sync',exact:true}));
      const dialog=await screen.findByRole('dialog',{name:/VTOP/});
      expect(syncs).toHaveLength(1);
      await act(()=>vi.advanceTimersByTimeAsync(30_000));
      expect(within(dialog).getByText('VTOP is not showing its CAPTCHA right now. Try again in a few minutes.')).toBeDefined();
      expect(challenges).toBe(15);
      fireEvent.click(await within(dialog).findByRole('button',{name:'Sync LMS and VITOL only'}));
      await waitFor(()=>expect(syncs).toHaveLength(2));
      expect(syncs[1]).toMatchObject({source:'all'});
    } finally {vi.useRealTimers();window.history.replaceState(null,'','/');}
  });
  it('shows a single sign-in progress state and preserves fields while refreshing CAPTCHA on failure',async()=>{
    let rejectLogin!: (result:{success:false;message:string}) => void;
    const login=vi.fn(()=>new Promise<{success:false;message:string}>(resolve=>{rejectLogin=resolve;}));
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    render(<VtopConnectModal isOpen onOtherWays={vi.fn()} onClose={vi.fn()}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect(document.querySelector('video')).toBeNull();
    fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
    fireEvent.change(screen.getByLabelText('Password'),{target:{value:' exact synthetic password '}});
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'MANUAL'}});
    const form=(screen.getByLabelText('Password') as HTMLInputElement).form!;
    act(()=>{
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(screen.getByText('Signing in to VTOP…')).toBeDefined();
    expect((screen.getByRole('button',{name:'Close dialog'}) as HTMLButtonElement).disabled).toBe(true);
    expect(login).toHaveBeenCalledOnce();
    expect(login).toHaveBeenCalledWith(expect.objectContaining({password:' exact synthetic password '}));
    rejectLogin({success:false,message:'Synthetic rejected credentials'});
    expect(await screen.findByText('Synthetic rejected credentials')).toBeDefined();
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe(' exact synthetic password ');
  });
});

function StateProbe() {
  const app=useApp();
  return <><span data-testid="events">{app.events.length}</span><span data-testid="auth">{String(app.isAuthenticated)}</span>
    <span data-testid="captcha-prompt-count">{app.captchaPromptCount}</span>
    <span role="status" data-feedback-type={app.feedbackMessage?.type}>{app.feedbackMessage?.text}</span>
    <button onClick={()=>void app.refreshData()}>Refresh test</button><button onClick={()=>void app.logout()}>Logout test</button></>;
}
const emptyWorkspace = {
  user:{id:'synthetic',studentId:'SYNTHETIC',name:'Synthetic',vtopConnected:true},
  events:[],changes:[],notifications:[],health:{},statusReports:{},
  dailySync:{available:true,enabled:false},
};
describe('React authentication state',()=>{
  it('clears a saved schedule when its session expires while the app is open offline',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar');
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    const expiresAt = Date.now()+30000;
    localStorage.setItem(offlineScheduleKey,JSON.stringify({...emptyWorkspace,expiresAt}));
    try {
      render(<AppProvider><App/></AppProvider>);
      await screen.findByText('You are offline.');
      vi.setSystemTime(expiresAt+1);
      fireEvent.focus(window);
      await screen.findByRole('heading',{name:'No saved schedule on this device'});
      expect(localStorage.getItem(offlineScheduleKey)).toBeNull();
    } finally {
      localStorage.removeItem(offlineScheduleKey);
      window.history.replaceState(null,'','/');
    }
  });

  it('reopens the last saved schedule offline and removes it when the live session has expired',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar');
    const online = vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
    let authenticated = true;
    const fixture = {...emptyWorkspace,events:[exam('saved-exam','2026-11-21')],expiresAt:Date.now()+3600000};
    const api = vi.fn(async(path:string) => {
      if (path==='/api/classrooms') return Response.json({rooms:[],personalEvents:[]});
      if (path==='/api/v1/sync') return Response.json({success:false,message:'VTOP is unavailable.'},{status:502});
      return authenticated ? Response.json(fixture) : Response.json({error:'AUTH_REQUIRED'},{status:401});
    });
    vi.stubGlobal('fetch',api);
    try {
      const first = render(<AppProvider><App/></AppProvider>);
      await within(await screen.findByRole('region',{name:'Selected date'})).findByText('Synthetic CAT1');
      fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
      await screen.findByText('VTOP is unavailable.');
      expect(JSON.parse(localStorage.getItem(offlineScheduleKey)!).events).toHaveLength(1);
      first.unmount();

      online.mockReturnValue(false);
      api.mockClear();
      render(<AppProvider><App/></AppProvider>);
      await screen.findByText('You are offline.');
      expect(within(screen.getByRole('region',{name:'Selected date'})).getByText('Synthetic CAT1')).toBeDefined();
      expect((screen.getByRole('button',{name:'Offline',exact:true}) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button',{name:'Add event',exact:true}) as HTMLButtonElement).disabled).toBe(true);
      expect(api).not.toHaveBeenCalled();

      online.mockReturnValue(true);
      authenticated = false;
      window.dispatchEvent(new Event('online'));
      await screen.findByRole('heading',{name:'Sign in to view your calendar'});
      expect(localStorage.getItem(offlineScheduleKey)).toBeNull();
      expect(screen.queryByText('Synthetic CAT1')).toBeNull();
    } finally {
      localStorage.removeItem(offlineScheduleKey);
      window.history.replaceState(null,'','/');
    }
  });

  it('makes the same destinations directly available in mobile and laptop navigation',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/settings');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json(emptyWorkspace)));
      render(<AppProvider><App/></AppProvider>);
      const desktop = [await screen.findByRole('navigation',{name:'Main navigation'}),screen.getByRole('navigation',{name:'Workspace'})].map(nav=>within(nav));
      const mobile = within(screen.getByRole('navigation',{name:'Mobile navigation'}));
      const destinations = ['/dashboard','/deadlines','/calendar','/rooms','/courses','/updates','/sources','/settings'];
      expect(mobile.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/dashboard','/deadlines','/calendar','/rooms']);
      expect(mobile.getAllByRole('link').map(link=>link.textContent)).toEqual(['Home','Upcoming','Calendar','Classrooms']);
      expect(desktop[0]!.getByRole('link',{name:'Exams & deadlines'}).getAttribute('href')).toBe('/deadlines');
      fireEvent.click(mobile.getByRole('button',{name:'More'}));
      const moreSheet = within(mobile.getByRole('group',{name:'More pages'}));
      expect(moreSheet.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/courses','/updates','/sources','/settings']);
      expect(mobile.getAllByRole('link').map(link=>link.getAttribute('href')).sort()).toEqual([...destinations].sort());
      expect(desktop.flatMap(nav=>nav.getAllByRole('link')).map(link=>link.getAttribute('href'))).toEqual(destinations);
      fireEvent.click(mobile.getByRole('link',{name:'Sources'}));
      expect(window.location.pathname).toBe('/sources');
      expect(desktop[1]!.getByRole('link',{name:'Sources'}).getAttribute('aria-current')).toBe('page');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it('gives an unknown URL a home link and Help a working VTOP destination', async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar/missing');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'AUTH_REQUIRED'},{status:401})));
      render(<AppProvider><App/></AppProvider>);
      expect(screen.getByRole('heading',{name:'Page not found'})).toBeDefined();
      expect(screen.getByRole('link',{name:'Go to home'}).getAttribute('href')).toBe('/');
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByText('The VTOP CAPTCHA takes a while'));
      expect(screen.getByRole('link',{name:"VTOP's own page"}).getAttribute('href')).toBe('https://vtopcc.vit.ac.in/vtop/open/page');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it.each([['/calendar',true],['/calendar',false],['/',false]] as const)('keeps Calendar deep links and opens overview from home after sign-in %s, sync success %s', async(startPage,syncSuccess)=>{
    state.mockApp=null;
    window.history.replaceState(null,'',startPage);
    let signedIn = false;
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
        if (path==='/api/v1/login/challenge') {
          return Response.json({success:true,sessionId:'calendar-fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/v1/login') {
          signedIn = true;
          return Response.json({success:true,user:emptyWorkspace.user,syncSuccess});
        }
        return signedIn ? Response.json(emptyWorkspace) : Response.json({error:'AUTH_REQUIRED'},{status:401});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Sign in with VTOP'}));
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      await screen.findByRole('heading',{name:startPage==='/'?/^(?:Connect your portals to see what is next|Nothing is due)$/:'November 2026',level:1});
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(window.location.pathname).toBe(startPage==='/'?'/dashboard':'/calendar');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it.each([true,false])('clears the stale reconnect prompt immediately after verified login with a queued job %s',async(queued)=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/sources');
    localStorage.removeItem(offlineScheduleKey);
    const expiredWorkspace={
      ...emptyWorkspace,
      expiresAt:Date.now()+300000,
      user:{...emptyWorkspace.user,vtopConnected:false},
      statusReports:{vtop:{status:'auth_required',isConfigured:false}},
    };
    const job={id:'vtop-fixture',source:queued?'all':'vtop',status:'queued'};
    let signedIn=false;
    let finishRefresh!:(response:Response)=>void;
    const delayedRefresh=new Promise<Response>(resolve=>{finishRefresh=resolve;});
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string,options?:RequestInit)=>{
        if (path==='/api/v1/login/challenge') {
          return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/v1/login') {
          expect(JSON.parse(String(options?.body)).syncAll).toBe(queued?true:undefined);
          signedIn=true;
          return Response.json({success:true,user:emptyWorkspace.user,syncJob:queued?job:undefined});
        }
        if (path==='/api/v1/sync/vtop-fixture') return Response.json({job});
        return signedIn ? delayedRefresh : Response.json(expiredWorkspace);
      }));
      render(<AppProvider><App/></AppProvider>);
      if (queued) {
        fireEvent.click(await screen.findByRole('button',{name:'Sync',exact:true}));
        await screen.findByRole('dialog',{name:'Sign in with VTOP'});
      } else {
        const vtopSection = await screen.findByRole('region',{name:'VTOP source'});
        fireEvent.click(within(vtopSection).getByRole('button',{name:'Sign in to VTOP',exact:true}));
      }
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      const action=await screen.findByRole('button',{name:'Sync VTOP',exact:true});
      expect((action as HTMLButtonElement).disabled).toBe(queued);
      expect(screen.queryByRole('button',{name:/^(Sign in to VTOP|(Re)?connect VTOP)$/i})).toBeNull();
      expect(screen.queryByRole('dialog',{name:'Connect Official VTOP Portal'})).toBeNull();
      await act(async()=>finishRefresh(Response.json({...emptyWorkspace,syncJob:queued?job:undefined})));
    } finally {
      window.history.replaceState(null,'','/');
      localStorage.removeItem(offlineScheduleKey);
    }
  });

  it('keeps the signed-in dashboard available when VTOP expires',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json({
        ...emptyWorkspace,user:{...emptyWorkspace.user,vtopConnected:false},
        statusReports:{vtop:{status:'auth_required',isConfigured:false}},
      })));
      render(<AppProvider><App/></AppProvider>);
      await screen.findByRole('heading',{name:/^(?:Connect your portals to see what is next|Nothing is due)$/,exact:true});
      expect(screen.getByText('VTOP signed you out.')).toBeDefined();
      expect(screen.getAllByRole('button',{name:'Sign in to VTOP',exact:true})).toHaveLength(1);
      expect(screen.getByRole('button',{name:'Sync',exact:true})).toBeDefined();
      expect(screen.queryByRole('button',{name:'Sign in with VTOP'})).toBeNull();
      expect(window.location.pathname).toBe('/dashboard');
    } finally {window.history.replaceState(null,'','/');}
  });

  it('walks through the workspace, opens Help, and lets the user restart the tour',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard');
    localStorage.removeItem(TUTORIAL_KEY);
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>({
        ok:true,status:200,json:async()=>emptyWorkspace,
      })));
      render(<AppProvider><App/></AppProvider>);
      await screen.findByRole('heading',{name:/^(?:Connect your portals to see what is next|Nothing is due)$/});
      expect(screen.queryByRole('heading',{name:'Sync your university data'})).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByRole('button',{name:'Start tutorial'}));
      await screen.findByRole('heading',{name:'Sync your university data'});
      for (const title of ['Plan your week','Share class reminders','Find help any time']) {
        fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));
        expect(screen.getByRole('heading',{name:title})).toBeDefined();
      }
      fireEvent.click(screen.getByRole('button',{name:'Open Help'}));
      expect(screen.getByRole('heading',{name:'Help',exact:true})).toBeDefined();
      expect(screen.getByText('How do class groups work?')).toBeDefined();
      expect(localStorage.getItem(TUTORIAL_KEY)).toBe('1');
      fireEvent.click(screen.getByRole('link',{name:'CATlas',exact:true}));
      expect(screen.queryByRole('heading',{name:'Sync your university data'})).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByRole('button',{name:'Start tutorial'}));
      expect(screen.getByRole('heading',{name:'Sync your university data'})).toBeDefined();
    } finally {
      localStorage.removeItem(TUTORIAL_KEY);
      window.history.replaceState(null,'','/');
    }
  });

  it('clears read items from the inbox, keeps history, and preserves read status after refresh', async () => {
    state.mockApp = null;
    let notifications = ['First update', 'Second update', 'Already read'].map((title, index) => ({
      id: String(index), title, notificationType: 'new_event', isRead: index === 2,
      createdAt: '2026-11-21T05:00:00Z',
    }));
    const fetchApi = vi.fn(async (url: string) => {
      const reply = (data: object) => ({ok: true, status: 200, json: async () => data});
      if (url === '/api/notifications/0/read') {
        notifications = notifications.map(item => item.id === '0' ? {...item, isRead: true} : item);
        return reply({success: true});
      }
      if (url === '/api/notifications/read-all') {
        const ids = notifications.filter(item => !item.isRead).map(item => item.id);
        notifications = notifications.map(item => ({...item, isRead: true}));
        return reply({success: true, ids});
      }
      return reply({...emptyWorkspace, notifications, changes: [{
        eventId: 'exam', fieldName: 'startsAt', oldValue: '10:00', newValue: '11:00',
        detectedAt: '2026-11-21T06:00:00Z',
      }]});
    });
    vi.stubGlobal('fetch', fetchApi);
    render(<AppProvider><UpdatesScreen/><StateProbe/></AppProvider>);
    await screen.findByText('First update');
    expect(screen.queryByText('Already read')).toBeNull();
    expect(screen.queryByRole('heading', {name: 'Schedule changes'})).toBeNull();

    fireEvent.click(screen.getAllByRole('button', {name: 'Mark read', exact: true})[0]!);
    expect(screen.queryByText('First update')).toBeNull();
    expect(screen.getByText('Second update')).toBeDefined();

    fireEvent.click(screen.getByRole('button', {name: 'Mark all read'}));
    await screen.findByText('You’re all caught up');
    fireEvent.click(screen.getByRole('button', {name: 'Refresh test'}));
    await waitFor(() => expect(fetchApi.mock.calls.filter(([url]) => url === '/api/v1/workspace')).toHaveLength(3));
    expect(screen.queryByText('Second update')).toBeNull();

    fireEvent.click(screen.getByRole('button', {name: 'History'}));
    expect(screen.getByRole('heading', {name: 'Schedule changes'})).toBeDefined();
    for (const title of ['First update', 'Second update', 'Already read']) {
      expect(screen.getByText(title)).toBeDefined();
    }
    expect(screen.queryByRole('button', {name: 'Mark read', exact: true})).toBeNull();
  });

  it('checks a new sync immediately and shows verified completion and its time', async()=>{
    state.mockApp=null;
    const completedAt = '2026-11-21T14:00:00Z';
    const job = {id:'synthetic-job',source:'lms',status:'queued'};
    let complete = false;
    let releaseStatus!: () => void;
    const statusGate = new Promise<void>(resolve => { releaseStatus = resolve; });
    const fetchApi = vi.fn(async (url:string) => {
      const respond = (body:object, status=200) => ({ok:true,status,json:async()=>body});
      if (url==='/api/v1/sync') return respond({job},202);
      if (url==='/api/v1/sync/synthetic-job') {
        await statusGate;
        complete=true;
        return respond({job:{...job,status:'succeeded'}});
      }
      if (url==='/api/v1/workspace' && complete) return respond({...emptyWorkspace,statusReports:{lms:{lastSuccessfulSyncAt:completedAt}}});
      return respond(emptyWorkspace);
    });
    vi.stubGlobal('fetch',fetchApi);
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button',{name:'Sync details'}));
    fireEvent.click(screen.getByRole('button',{name:'Sync LMS'}));
    await screen.findByRole('button',{name:'Waiting to sync'});
    await waitFor(()=>expect(fetchApi.mock.calls.some(([path])=>path==='/api/v1/sync/synthetic-job')).toBe(true));
    expect(screen.queryByText('Synced.')).toBeNull();
    releaseStatus();
    await screen.findByText('Synced.');
    fireEvent.click(screen.getByRole('button',{name:'Sync details'}));
    await waitFor(()=>expect(document.querySelector('time')?.getAttribute('datetime')).toBe(completedAt));
  });

  it.each([
    {
      name: 'synchronous verified_empty response',
      payload: {
        success: true,
        partial: false,
        results: { vtop: { state: 'verified_empty' }, lms: { state: 'synchronized' } },
        message: 'VTOP verified an empty schedule. LMS updated.',
      },
      status: 200,
      expectedToast: 'Synced.',
    },
    {
      name: 'partial synchronous sync response',
      payload: {
        success: false,
        partial: true,
        outcomes: { vtop: { added: 0, updated: 0 } },
        results: { vtop: { state: 'verified_empty' }, lms: { state: 'upstream_unavailable' } },
        message: 'VTOP verified an empty schedule. LMS temporarily unavailable.',
      },
      status: 200,
      expectedToast: 'Synced, except LMS. Open Sync for details.',
      expectedTone: 'warning',
    },
    {
      name: 'LMS sign-in refusal',
      payload: {
        success: false,
        partial: false,
        failures: { lms: 'AUTH_EXPIRED' },
        results: { lms: { state: 'sign_in_required', code: 'AUTH_EXPIRED' } },
        message: 'LMS requires sign-in.',
      },
      status: 502,
      expectedToast: 'LMS needs you to sign in again.',
      expectedTone: 'warning',
      expectedCaptchaPrompts: 0,
    },
    {
      name: 'auth_required synchronous sync response',
      payload: {
        success: false,
        partial: false,
        outcomes: {},
        failures: { vtop: 'AUTH_EXPIRED' },
        statusReports: { vtop: { status: 'auth_required' } },
        results: { vtop: { state: 'sign_in_required', code: 'AUTH_EXPIRED' } },
        message: 'VTOP requires sign-in.',
      },
      status: 502,
      expectedToast: 'VTOP needs you to sign in again before it can sync.',
      expectedTone: 'info',
      expectedCaptchaPrompts: 1,
    },
    {
      name: 'all-failed synchronous sync response',
      payload: {
        success: false,
        partial: false,
        outcomes: {},
        results: {
          vtop: { state: 'upstream_unavailable' },
          lms: { state: 'upstream_unavailable', dependency: 'vtop' },
        },
        message: 'VTOP temporarily unavailable. LMS temporarily unavailable (requires access to VTOP).',
      },
      status: 502,
      expectedToast: 'Sync finished — open Sync to check details.',
      expectedTone: 'warning',
    },
  ])('shows concise sync toast for $name without dumping verbose empty-schedule text', async ({ payload, status, expectedToast, expectedTone, expectedCaptchaPrompts = 0 }) => {
    state.mockApp = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/sync') return Response.json(payload, { status });
      return Response.json(emptyWorkspace);
    }));
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));
    const toast = await screen.findByText(expectedToast);
    if (expectedTone) expect(toast.getAttribute('data-feedback-type')).toBe(expectedTone);
    expect(screen.getByTestId('captcha-prompt-count').textContent).toBe(String(expectedCaptchaPrompts));
    expect(screen.queryByText(/verified an empty schedule/i)).toBeNull();
  });

  it('says which portal signed the student out on the Deadlines page', () => {
    state.mockApp.sourceReports = { vtop: { status: 'live_synced' }, lms: { status: 'auth_required', isConfigured: true } };
    render(<DeadlinesScreen source="lms" />);
    expect(screen.getByText('LMS signed you out.')).toBeDefined();
  });

  it('hides diagnostic lastErrorMessage strings on the Deadlines page and distinguishes incomplete syncs', () => {
    state.mockApp.events = [];
    state.mockApp.sourceReports = {
      vtop: { status: 'live_synced' },
      lms: { status: 'degraded', isConfigured: true, lastErrorMessage: 'Some course or calendar details could not be verified.' },
      vitol: { status: 'degraded', isConfigured: true, lastErrorMessage: 'VTOP account discovery is required. Source not connected' },
    };
    const view = render(<DeadlinesScreen source="lms" />);
    expect(screen.queryByText(/Some course or calendar details/)).toBeNull();
    expect(screen.getByText('Nothing here right now.')).toBeDefined();
    expect(document.body.textContent).not.toMatch(/could not|You're free/);
    view.rerender(<DeadlinesScreen source="vitol" />);
    expect(screen.queryByText(/VTOP account discovery is required/)).toBeNull();
    expect(screen.getByText('Nothing here right now.')).toBeDefined();
    expect(document.body.textContent).not.toMatch(/could not|You're free/);
  });

  it('shows concise sync toast on async syncJob completion with verified_empty and partial results', async () => {
    state.mockApp = null;
    const job = { id: 'empty-job', source: 'all', status: 'queued' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/sync') return Response.json({ job }, { status: 202 });
      if (url === '/api/v1/sync/empty-job') {
        return Response.json({
          job: {
            ...job,
            status: 'succeeded',
            message: 'VTOP verified an empty schedule. LMS temporarily unavailable.',
            results: { vtop: { state: 'verified_empty' }, lms: { state: 'upstream_unavailable' } },
          },
        });
      }
      return Response.json(emptyWorkspace);
    }));
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));
    await screen.findByText('Synced, except LMS. Open Sync for details.');
    expect(screen.queryByText(/verified an empty schedule/i)).toBeNull();
  });

  it('displays what each portal holds, with counts and status, in the sync details', () => {
    state.mockApp.events = [
      exam('e1', '2026-12-10'),
      exam('e2', '2026-12-12'),
      { ...exam('a1', '2026-12-14'), origin: 'lms', kind: 'da' },
    ];
    state.mockApp.academicCalendar = [
      { date: '2026-12-01', label: 'Instructional day', dayType: 'instructional' },
      { date: '2026-12-02', label: 'Instructional day', dayType: 'instructional' },
      { date: '2026-12-03', label: 'Holiday', dayType: 'holiday' },
    ];
    state.mockApp.sourceReports = {
      vtop: { status: 'live_synced', lastSuccessfulSyncAt: '2026-11-21T04:00:00Z' },
      lms: { status: 'degraded', lastErrorMessage: 'LMS timed out.', lastSuccessfulSyncAt: '2026-11-21T03:00:00Z' },
      vitol: { status: 'auth_required' },
    };

    render(<SyncButton onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sync details' }));

    const dialog = screen.getByRole('dialog', { name: 'Sync' });

    const vtopRow = dialog.querySelector('li[data-source="vtop"]') as HTMLElement;
    expect(within(vtopRow).getByText('2 exams')).toBeDefined();
    expect(within(vtopRow).getByText('Synced')).toBeDefined();

    const lmsRow = dialog.querySelector('li[data-source="lms"]') as HTMLElement;
    expect(within(lmsRow).getByText('1 assignment')).toBeDefined();
    expect(within(lmsRow).getByText('Partly read')).toBeDefined();
    expect(within(lmsRow).getByText('LMS timed out.')).toBeDefined();

    const vitolRow = dialog.querySelector('li[data-source="vitol"]') as HTMLElement;
    expect(within(vitolRow).getByText('No quizzes')).toBeDefined();
    expect(within(vitolRow).getByText('Signed out')).toBeDefined();
  });

  it.each([
    {status:200, challenge:false, attempts:2},
    {status:403, challenge:true, attempts:1},
  ])('handles an HTML CAPTCHA response with status $status', async ({status, challenge, attempts}) => {
    state.mockApp = null;
    let calls = 0;
    vi.stubGlobal('fetch',vi.fn(async (path:string)=>{
      if (path !== '/api/v1/login/challenge') return Response.json({error:'AUTH_REQUIRED'},{status:401});
      calls++;
      if (calls === 1) return new Response('<!DOCTYPE html><title>Unexpected page</title>',{
        status, headers:challenge ? {'cf-mitigated':'challenge'} : {},
      });
      return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    }));
    const onOtherWays=vi.fn();
    render(<AppProvider><VtopConnectModal isOpen onOtherWays={onOtherWays} onClose={()=>{}}/></AppProvider>);
    if (challenge) {await screen.findByText('CATlas could not reach the sign-in service. Try again later.');expect(onOtherWays).not.toHaveBeenCalled();}
    else await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect(calls).toBe(attempts);
    expect(screen.queryByText(/Unexpected token|DOCTYPE/)).toBeNull();
  });

  it('never repopulates private events from a stale response after logout',async()=>{
    state.mockApp=null;
    let release:(value:any)=>void=()=>{};let delayed=false;
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
      if(url==='/api/v1/logout')return {ok:true,status:200,json:async()=>({success:true})};
      if(url==='/api/v1/workspace' && delayed)return {ok:true,status:200,json:()=>new Promise(resolve=>{release=resolve;})};
      return {ok:true,status:200,json:async()=>emptyWorkspace};
    }));
    render(<AppProvider><StateProbe/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    delayed=true;fireEvent.click(screen.getByRole('button',{name:'Refresh test'}));
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.filter(c=>c[0]==='/api/v1/workspace').length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole('button',{name:'Logout test'}));
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('false'));
    release({...emptyWorkspace,events:[exam('stale','2026-12-12')]});
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(screen.getByTestId('events').textContent).toBe('0');
  });

  it('defaults to General Semester, lists only General-category tracks, and switches to General Flexible', async () => {
    state.mockApp = null;
    window.history.replaceState(null, '', '/calendar');
    try {
      const entryA = {
        id: 'acal-1',
        date: '2026-12-10',
        title: 'First Instructional Day',
        type: 'instructional',
        category: 'General',
        semesterId: 'CH20262705',
        classGroupId: 'ALL',
      };
      const entryB = {
        id: 'acal-2',
        date: '2026-12-15',
        title: 'Flexible Track Workshop',
        type: 'other',
        category: 'General',
        semesterId: 'CH20262705',
        classGroupId: 'ALL02',
      };
      vi.stubGlobal('fetch', vi.fn(async (path: string) => {
        if (path === '/api/classrooms') return Response.json({ rooms: [], personalEvents: [] });
        return Response.json({
          ...emptyWorkspace,
          academicCalendar: [entryA],
          academicCalendarGroups: DEFAULT_CALENDAR_GROUPS,
          academicCalendarByGroup: {
            ALL: [entryA],
            ALL02: [entryB],
          },
        });
      }));
      render(<AppProvider><App /></AppProvider>);
      const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Select academic calendar group' });
      await waitFor(() => expect(select.value).toBe('ALL'));
      const optionLabels = [...select.options].map(option => option.textContent);
      expect(optionLabels).toEqual(['General Semester', 'General Flexible', 'General Freshers', 'General LAW']);
      expect(optionLabels).not.toContain('Flexible Freshers');
      expect(optionLabels).not.toContain('Cohort LAW');
      expect(optionLabels).not.toContain('Flexible Research');
      expect(optionLabels).not.toContain('Weekend Intra Semester');

      fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));
      expect(screen.getByText('First Instructional Day')).toBeDefined();
      expect(screen.queryByText('Flexible Track Workshop')).toBeNull();

      fireEvent.change(select, { target: { value: 'ALL02' } });
      await screen.findByText('Flexible Track Workshop');
      expect(screen.queryByText('First Instructional Day')).toBeNull();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('shows an actionable partial sync diagnosis rather than implying a disconnected portal', () => {
    state.mockApp.sourceReports.lms = {status:'degraded',isConfigured:true,itemsDetected:0,lastErrorMessage:'Connected; partial sync: the enrolled course list could not be verified. Previously verified records are retained.'};
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText('Partly synced')).toBeDefined();
    expect(screen.getByText(/the enrolled course list could not be verified/)).toBeDefined();
    cleanup();
    state.mockApp.sourceReports.lms = {status:'degraded',isConfigured:true,itemsDetected:0,calendarVerifiedAt:'2026-12-19T12:30:00.000Z',calendarAssessmentCount:0,courseMapping:[{title:'Synthetic Course',instructors:['Iris Example'],candidateCodes:['TEST1001'],state:'instructor_mismatch_or_ambiguous'}]};
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText(/Your LMS calendar was read 19 Dec 2026/)).toBeDefined();
    expect(screen.getByText('How 1 portal courses compare with VTOP: 0 matched')).toBeDefined();
    expect(screen.getByText('A different teacher or section, Iris Example')).toBeDefined();
    expect(screen.getByText('Synthetic Course')).toBeDefined();

  });

  it('connects LMS with its own password from Sources', async () => {
    state.mockApp.sourceReports.lms = { status: 'degraded', isConfigured: true, itemsDetected: 3, lastErrorMessage: 'Partial match.' };
    state.mockApp.sourceReports.vitol = { status: 'degraded', isConfigured: true, itemsDetected: 0 };
    state.mockApp.events = [{ ...exam('q1'), origin: 'vitol', kind: 'quiz' }];
    state.mockApp.refreshData = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/sources/lms/connect') {
        expect(options?.method).toBe('POST');
        expect(JSON.parse(String(options?.body))).toEqual({ password: 'custom-lms-password' });
        return Response.json({ success: true, statusReports: {}, health: {}, events: [] });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('region', { name: 'LMS source' })).getByRole('button', { name: 'Change sign-in' }));
    const dialog = screen.getByRole('dialog', { name: 'Connect LMS' });
    fireEvent.change(within(dialog).getByLabelText('LMS password'), { target: { value: 'custom-lms-password' } });
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sources/lms/connect', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(state.mockApp.refreshData).toHaveBeenCalled());
  });

  it('asks for the password when LMS refused the one from VTOP, and says when the new one is wrong too', async () => {
    state.mockApp.sourceReports.lms = { source: 'lms', displayName: 'LMS', status: 'auth_required', isConfigured: false, itemsDetected: 0, lastErrorCode: 'AUTH_EXPIRED', lastErrorMessage: 'University rejected the account credentials published in VTOP: invalid login.' };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, error: 'AUTH_EXPIRED', message: 'University rejected the account credentials published in VTOP: invalid login.' }, { status: 401 })));
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    const lms = screen.getByRole('region', { name: 'LMS source' });
    expect(within(lms).getByText(/LMS did not accept the password, so it has probably changed\./)).toBeDefined();
    fireEvent.click(within(lms).getByRole('button', { name: 'Enter password' }));
    const dialog = screen.getByRole('dialog', { name: 'Connect LMS' });
    fireEvent.change(within(dialog).getByLabelText('LMS password'), { target: { value: 'mistyped' } });
    fireEvent.submit(dialog.querySelector('form')!);
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/LMS did not accept that password/);
  });

  it('opens CAPTCHA modal automatically after sync expires and syncs all sources once verified', async () => {
    state.mockApp = null;
    window.history.replaceState(null, '', '/dashboard');
    let reauthenticated = false;
    const syncBodies: Array<{ source?: string }> = [];
    try {
      vi.stubGlobal('fetch', vi.fn(async (path: string, options?: RequestInit) => {
        if (path === '/api/v1/sync') {
          const body = JSON.parse(String(options?.body ?? '{}')) as { source?: string };
          syncBodies.push(body);
          if (!reauthenticated) {
            return Response.json({
              success: false,
              partial: false,
              outcomes: {},
              failures: { vtop: 'AUTH_EXPIRED' },
              statusReports: { vtop: { status: 'auth_required', isConfigured: false } },
              results: { vtop: { state: 'sign_in_required', code: 'AUTH_EXPIRED' } },
            }, { status: 502 });
          }
          return Response.json({
            success: true,
            partial: false,
            results: { vtop: { state: 'verified_empty' }, lms: { state: 'synchronized' } },
          });
        }
        if (path === '/api/v1/login/challenge') {
          return Response.json({ success: true, sessionId: 'reauth-session', captchaImage: 'data:image/png;base64,c3ludGhldGlj' });
        }
        if (path === '/api/v1/login') {
          const body = JSON.parse(String(options?.body ?? '{}')) as { syncAll?: boolean };
          expect(body.syncAll).toBe(true);
          reauthenticated = true;
          return Response.json({ success: true, user: emptyWorkspace.user, syncDeferred: true });
        }
        return Response.json(emptyWorkspace);
      }));
      render(<AppProvider><App /></AppProvider>);
      fireEvent.click(await screen.findByRole('button', { name: 'Sync', exact: true }));
      await screen.findByRole('dialog', { name: 'Sign in to VTOP again' });
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      fireEvent.change(screen.getByLabelText('VTOP username'), { target: { value: 'SYNTHETIC' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'), { target: { value: 'FIXTURE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await screen.findByText('Synced.');
      expect(syncBodies).toEqual([{ source: 'all' }, { source: 'all' }]);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('gates calendar day types and holidays by the active source filter', () => {
    state.mockApp.events = [exam('e1', '2026-11-18')];
    state.mockApp.academicCalendar = [
      { id: 'hol-1', date: '2026-11-15', title: 'Diwali Holiday', type: 'holiday', category: 'General' },
    ];
    render(<CalendarScreen onReconnectVtop={vi.fn()} />);

    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBe('true');
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBe('exam');

    fireEvent.click(screen.getByRole('button', { name: 'LMS' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-day-type')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'VTOP' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBe('exam');

    fireEvent.click(screen.getByRole('button', { name: 'Academic calendar' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBe('true');
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBeNull();
  });

  it('counts only visible official exams in the sync details', () => {
    state.mockApp.events = [exam('dated', '2026-12-10'), exam('undated')];
    render(<SyncButton onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sync details' }));
    const dialog = screen.getByRole('dialog', { name: 'Sync' });
    const vtopRow = dialog.querySelector('li[data-source="vtop"]') as HTMLElement;
    expect(within(vtopRow).getByText('1 exam')).toBeDefined();
  });

  it('handles non-JSON 502 HTML responses in SourcesScreen without leaking SyntaxError', async () => {
    state.mockApp.sourceReports.vtop = { status: 'connected', isConfigured: true };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 })));
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: "Use VTOP's account" }));
    await screen.findByText('VTOP could not be reached. Try again.');
    expect(screen.queryByText(/Unexpected token|JSON/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByText('VTOP could not be reached. Try again.')).toBeNull();
  });

  it('filters system alerts in UpdatesScreen with System pill', () => {
    state.mockApp.notifications = [
      { id: 'n1', notificationType: 'source_health_alert', isRead: false, createdAt: '2026-11-21T05:00:00Z', title: 'VTOP session degraded', body: 'Check Sources' },
      { id: 'n2', notificationType: 'schedule_changed', isRead: false, createdAt: '2026-11-21T05:00:00Z', title: 'Exam moved', body: 'New date' },
    ];
    render(<UpdatesScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(screen.getByText('VTOP session degraded')).toBeDefined();
    expect(screen.queryByText('Exam moved')).toBeNull();
  });

  it('preserves confirmed empty schedule and deadlines copy on DashboardScreen when lastSuccessfulSyncAt exists despite auth_required', () => {
    const lastSuccessfulSyncAt = '2026-11-21T04:00:00Z';
    state.mockApp.events = [];
    state.mockApp.sourceReports = {
      vtop: { status: 'auth_required', lastSuccessfulSyncAt },
      lms: { status: 'auth_required', lastSuccessfulSyncAt },
      vitol: { status: 'auth_required', lastSuccessfulSyncAt },
    };
    render(<DashboardScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Nothing is due' })).toBeDefined();
    expect(screen.getByText('Nothing coming up.')).toBeDefined();
    expect(screen.getAllByText('Signed out, showing saved data')).toHaveLength(3);
  });

  it('auto-loads ALL when empty and switches between General-category tracks via dropdown', async () => {
    const selectAcademicCalendarGroup = vi.fn().mockResolvedValue(undefined);
    const entryGeneral = {
      id: 'acal-all-1',
      date: '2026-11-24',
      title: 'Regular Classes Begin',
      type: 'instructional',
      category: 'General',
      semesterId: 'CH20262705',
      classGroupId: 'ALL',
    };
    const entryFlexible = {
      id: 'acal-all02-1',
      date: '2026-11-24',
      title: 'Flexible Course Review',
      type: 'other',
      category: 'General',
      semesterId: 'CH20262705',
      classGroupId: 'ALL02',
    };
    state.mockApp.academicCalendar = [];
    state.mockApp.academicCalendarGroups = DEFAULT_CALENDAR_GROUPS;
    state.mockApp.academicCalendarGroupId = 'ALL';
    state.mockApp.academicCalendarByGroup = {};
    state.mockApp.selectAcademicCalendarGroup = selectAcademicCalendarGroup;
    state.mockApp.loadingAcademicGroup = null;

    const view = render(<CalendarScreen onReconnectVtop={vi.fn()} />);
    await waitFor(() => expect(selectAcademicCalendarGroup).toHaveBeenCalledWith('ALL', true));
    expect(selectAcademicCalendarGroup).not.toHaveBeenCalledWith('__ALL_GROUPS__');

    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Select academic calendar group' });
    expect(select.value).toBe('ALL');
    expect([...select.options].map(option => option.textContent)).toEqual([
      'General Semester',
      'General Flexible',
      'General Freshers',
      'General LAW',
    ]);

    state.mockApp.loadingAcademicGroup = 'ALL';
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);
    expect(screen.getByText('Loading General Semester…')).toBeDefined();

    state.mockApp.loadingAcademicGroup = null;
    state.mockApp.academicCalendar = [entryGeneral];
    state.mockApp.academicCalendarByGroup = {
      ALL: [entryGeneral],
      ALL02: [entryFlexible],
    };
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Inspect 2026-11-24/ }));
    const details = screen.getByRole('region', { name: 'Selected date' });
    expect(within(details).getByText('Regular Classes Begin')).toBeDefined();
    expect(within(details).queryByText('Flexible Course Review')).toBeNull();
    expect(within(details).getByText(/General Semester/)).toBeDefined();

    fireEvent.change(select, { target: { value: 'ALL02' } });
    expect(selectAcademicCalendarGroup).toHaveBeenCalledWith('ALL02');

    state.mockApp.academicCalendarGroupId = 'ALL02';
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);
    expect(within(details).getByText('Flexible Course Review')).toBeDefined();
    expect(within(details).queryByText('Regular Classes Begin')).toBeNull();
    expect(within(details).getByText(/General Flexible/)).toBeDefined();
  });

  it('orders Agenda upcoming dates before Earlier past dates and avoids academic detail/category duplication', () => {
    state.mockApp.events = [
      exam('past-old', '2026-08-11'),
      exam('past-recent', '2026-10-15'),
      exam('future-one', '2026-12-18'),
    ];
    state.mockApp.academicCalendar = [
      {
        id: 'acal-pongal',
        date: '2026-12-19',
        title: 'Pongal (Holiday)',
        detail: '(Holiday)',
        type: 'holiday',
        category: 'Holiday',
      },
      {
        id: 'acal-order',
        date: '2026-12-20',
        title: 'Instructional Day',
        detail: '(Mon Day Order)',
        type: 'instructional',
        category: 'General',
      },
    ];
    render(<CalendarScreen onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));

    const agenda = document.querySelector('.page > .stack') as HTMLElement;
    const allDates = [...agenda.querySelectorAll('time[datetime]')].map(el => el.getAttribute('datetime'));
    expect(allDates).toEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-10-15', '2026-08-11']);

    const earlier = within(agenda).getByRole('region', { name: 'Earlier' });
    expect(within(earlier).getByText('15 October 2026')).toBeDefined();
    expect(within(earlier).getByText('11 August 2026')).toBeDefined();

    const pongalRow = agenda.querySelector('[data-event-id="acal-pongal"]') as HTMLElement;
    expect(within(pongalRow).queryByText('(Holiday)')).toBeNull();
    expect(pongalRow.querySelector('.row-title')?.textContent).toBe('Pongal (Holiday)');
    expect(pongalRow.querySelector('.tag')?.textContent).toBe('Holiday');
    expect(pongalRow.querySelector('.row-sub')?.textContent).toBe('VTOP Academic Calendar, Holiday');

    const orderRow = agenda.querySelector('[data-event-id="acal-order"]') as HTMLElement;
    expect(orderRow.querySelector('.row-title')?.textContent).toBe('Instructional Day');
    expect(within(orderRow).getByText('(Mon Day Order)')).toBeDefined();
    expect(orderRow.querySelector('.tag')).toBeNull();
  });

  it('names every switch and select in Sources and Settings', () => {
    state.mockApp.notifications = [];
    state.mockApp.changes = [];
    state.mockApp.dailySync = { available: true, enabled: false };
    state.mockApp.sourceReports.vtop = {
      status: 'connected',
      isConfigured: true,
      semesters: [{ id: 'CH20262701', label: 'Fall Semester 2026-27' }],
      semesterId: 'CH20262701',
    };
    render(
      <>
        <UpdatesScreen />
        <SourcesScreen onOpenVtop={vi.fn()} />
        <SettingsScreen />
      </>
    );
    expect(screen.getByRole('switch', { name: 'Sync by itself' })).toBeDefined();
    expect(screen.getByRole('switch', { name: 'Calendar alerts in Notifications' })).toBeDefined();
    expect(screen.getByRole('combobox', { name: 'Semester' })).toBeDefined();
  });

  it('lists exams, assignments and quizzes in time order under This week, Next week and Later on /deadlines', () => {
    state.mockApp.events = [
      exam('exam-1', '2026-11-25'),
      { ...exam('assign-1'), origin: 'lms', kind: 'da', title: 'Fictional Assignment 1', dueAt: '2026-11-23T12:00:00Z' },
      { ...exam('quiz-1'), origin: 'vitol', kind: 'quiz', title: 'Fictional Quiz 1', dueAt: '2026-12-01T10:00:00Z' },
      { ...exam('assign-2'), origin: 'lms', kind: 'da', title: 'Fictional Assignment 2', dueAt: '2026-12-10T10:00:00Z' },
    ];
    state.mockApp.sourceReports = {
      vtop: { status: 'live_synced', isConfigured: true },
      lms: { status: 'live_synced', isConfigured: true },
      vitol: { status: 'live_synced', isConfigured: true },
    };
    const view = render(<DeadlinesScreen />);
    expect(screen.getByRole('heading', { name: 'Exams and deadlines', level: 1 })).toBeDefined();

    const thisWeek = screen.getByRole('region', { name: 'This week' });
    expect([...thisWeek.querySelectorAll('[data-event-id]')].map(el => el.getAttribute('data-event-id'))).toEqual(['assign-1', 'exam-1']);
    const nextWeek = screen.getByRole('region', { name: 'Next week' });
    expect([...nextWeek.querySelectorAll('[data-event-id]')].map(el => el.getAttribute('data-event-id'))).toEqual(['quiz-1']);
    const later = screen.getByRole('region', { name: 'Later' });
    expect([...later.querySelectorAll('[data-event-id]')].map(el => el.getAttribute('data-event-id'))).toEqual(['assign-2']);

    state.mockApp.events = [];
    view.rerender(<DeadlinesScreen />);
    expect(screen.queryByRole('region', { name: 'This week' })).toBeNull();
    expect(screen.getByText('Nothing here right now.')).toBeDefined();
    for (const report of Object.values(state.mockApp.sourceReports) as Array<{lastSuccessfulSyncAt?: string}>) report.lastSuccessfulSyncAt = '2026-11-21T04:00:00Z';
    view.rerender(<DeadlinesScreen />);
    expect(screen.getByText("You're free. Nothing is due.")).toBeDefined();
  });

  it('shows the shared Exams and deadlines tabs with exact hrefs, counts and aria-current across all four views', () => {
    state.mockApp.events = [
      exam('exam-1', '2026-11-25'),
      { ...exam('assign-1'), origin: 'lms', kind: 'da', title: 'Fictional Assignment', dueAt: '2026-11-23T12:00:00Z' },
      { ...exam('quiz-1'), origin: 'vitol', kind: 'quiz', title: 'Fictional Quiz', dueAt: '2026-12-01T10:00:00Z' },
    ];
    state.mockApp.review = [{ id: 'rev-1', source: 'lms', title: 'Unmatched Course', teachers: [], reason: 'not_in_timetable', suggestedClassIds: [], items: [] }];

    const views: Array<[string, React.ReactElement]> = [
      ['/deadlines', <DeadlinesScreen />],
      ['/exams', <ExamsScreen />],
      ['/assignments', <DeadlinesScreen source="lms" />],
      ['/quizzes', <DeadlinesScreen source="vitol" />],
    ];
    for (const [activeHref, element] of views) {
      const rendered = render(element);
      expect(screen.getByRole('heading', { name: 'Exams and deadlines', level: 1 })).toBeDefined();
      const tabs = within(screen.getByRole('navigation', { name: 'Exams and deadlines' })).getAllByRole('link');
      expect(tabs.map(tab => tab.getAttribute('href'))).toEqual(['/deadlines', '/exams', '/assignments', '/quizzes']);
      expect(tabs.map(tab => tab.textContent)).toEqual(['All4', 'Exams1', 'Assignments2', 'Quizzes1']);
      expect(tabs.map(tab => tab.getAttribute('aria-current'))).toEqual(
        ['/deadlines', '/exams', '/assignments', '/quizzes'].map(href => (href === activeHref ? 'page' : null))
      );
      rendered.unmount();
    }
  });

  it('shows the calendar colour legend only with day-type data in Month and Week, and labels each day-type cell accessibly', () => {
    state.mockApp.events = [];
    state.mockApp.academicCalendar = [];
    const view = render(<CalendarScreen onReconnectVtop={vi.fn()} />);
    expect(screen.queryByRole('list', { name: 'What the colours mean' })).toBeNull();

    state.mockApp.events = [exam('exam-nov', '2026-11-18')];
    state.mockApp.academicCalendar = [
      { id: 'teach-1', date: '2026-11-16', title: 'Instructional Day', type: 'instructional', category: 'General' },
      { id: 'hol-1', date: '2026-11-17', title: 'Festival Holiday', type: 'holiday', category: 'General' },
    ];
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);

    const legend = screen.getByRole('list', { name: 'What the colours mean' });
    expect([...legend.querySelectorAll('li')].map(li => li.textContent)).toEqual(['Teaching day', 'Exam day', 'Holiday', 'No classes']);

    const teachCell = screen.getByRole('button', { name: 'Inspect 2026-11-16, 1 event, Teaching day' });
    const holidayCell = screen.getByRole('button', { name: 'Inspect 2026-11-17, 1 event, Holiday' });
    const examCell = screen.getByRole('button', { name: 'Inspect 2026-11-18, 1 event, Exam day' });
    expect(teachCell.getAttribute('data-day-type')).toBe('instructional');
    expect(holidayCell.getAttribute('data-day-type')).toBe('holiday');
    expect(examCell.getAttribute('data-day-type')).toBe('exam');

    fireEvent.click(holidayCell);
    const details = screen.getByRole('region', { name: 'Selected date' });
    expect(details.querySelector('.cal-selected-type')?.textContent).toBe('Holiday');

    fireEvent.click(screen.getByRole('button', { name: 'Week', exact: true }));
    expect(screen.getByRole('list', { name: 'What the colours mean' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));
    expect(screen.queryByRole('list', { name: 'What the colours mean' })).toBeNull();
  });
});
