import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Bell,CalendarDays,CircleHelp,ClipboardList,Download,House,Library,ListChecks,LogOut,Menu,Moon,Plug,Settings,Sun,Users,X} from 'lucide-react';
import {useApp} from './context/AppContext.js';
import {LandingScreen} from './screens/LandingScreen.js';
import {DashboardScreen} from './screens/DashboardScreen.js';
import {ExamsScreen} from './screens/ExamsScreen.js';
import {CoursesScreen,CourseDetailScreen} from './screens/CoursesScreen.js';
import {DeadlinesScreen} from './screens/DeadlinesScreen.js';
import {CalendarScreen} from './screens/CalendarScreen.js';
import {ExamDetailScreen} from './screens/ExamDetailScreen.js';
import {UpdatesScreen} from './screens/UpdatesScreen.js';
import {SourcesScreen} from './screens/SourcesScreen.js';
import {RoomsScreen} from './screens/RoomsScreen.js';
import {RoomDetailScreen} from './screens/RoomDetailScreen.js';
import {NewDeadlineScreen} from './screens/NewDeadlineScreen.js';
import {InviteModal} from './screens/InviteModal.js';
import {SettingsScreen} from './screens/SettingsScreen.js';
import {HelpScreen} from './screens/HelpScreen.js';
import {AppTutorial,TUTORIAL_KEY,tutorialSteps} from './components/AppTutorial.js';
import {VtopConnectModal} from './components/VtopConnectModal.js';
import {Button} from './components/Button.js';
import {Go} from './components/Go.js';
import {InstallAppInstructions,useAppInstall} from './components/InstallApp.js';
import {SyncButton} from './components/SyncButton.js';
import {ArrivalAnnouncement} from './components/Arrivals.js';
import {UpdateNotice} from './components/UpdateNotice.js';
import {officialVtopUrl} from './vtop.js';
import {formatRelativeAge} from './format.js';
import {LinkPhoneModal} from './components/LinkPhoneModal.js';
import type {ScreenId} from './types.js';

type NavItem={id:ScreenId;label:string;icon:typeof House};
const main:NavItem[]=[
  {id:'dashboard',label:'Home',icon:House},
  {id:'courses',label:'Courses',icon:Library},
  {id:'exams',label:'Exams',icon:ClipboardList},
  {id:'deadlines',label:'Deadlines',icon:ListChecks},
  {id:'calendar',label:'Calendar',icon:CalendarDays},
  {id:'rooms',label:'Classrooms',icon:Users},
];
const tools:NavItem[]=[
  {id:'updates',label:'Notifications',icon:Bell},
  {id:'sources',label:'Sources',icon:Plug},
  {id:'settings',label:'Settings',icon:Settings},
];
const phoneTabs:ScreenId[]=['dashboard','exams','deadlines','courses'];
const offlinePages:ScreenId[]=['dashboard','courses','course-detail','exams','exam-detail','calendar','deadlines','assignments','quizzes'];

export function App() {
  const [linkCode,setLinkCode]=useState<string|null>(()=>/^#link=([A-Za-z0-9-]{10,14})$/.exec(window.location.hash)?.[1] ?? null);
  useEffect(()=>{
    // Take a scanned code out of the address bar and history as soon as it has been read.
    if (window.location.hash.startsWith('#link=')) window.history.replaceState(null,'',window.location.pathname+window.location.search);
  },[]);
  const [mobileMore,setMobileMore]=useState(false);
  const mobileNavRef=useRef<HTMLElement>(null);
  const [loginTarget,setLoginTarget]=useState<'vtop'|'all'|null>(null);
  const [blockedLoginTarget,setBlockedLoginTarget]=useState<'vtop'|'all'|null>(null);
  const showLogin=loginTarget!==null;
  const openSyncLogin=useCallback((syncAll=false)=>{
    setBlockedLoginTarget(null);
    setLoginTarget(syncAll?'all':'vtop');
  },[]);
  const openLogin=useCallback(()=>openSyncLogin(true),[openSyncLogin]);
  const [tutorialStep,setTutorialStep]=useState<number|null>(null);
  const toast=useRef<HTMLDivElement>(null);
  const toastTimer=useRef<number|undefined>(undefined);
  const {activeScreen,selectedRoomId,navigateTo,isAuthenticated,isOffline,offlineSavedAt,isLoading,currentUser,sourceReports,logout,theme,toggleTheme,notifications,review=[],feedbackMessage,clearFeedback,refreshData,syncInProgress,syncJob,captchaPromptCount=0}=useApp();
  const lastCaptchaPrompt=useRef(captchaPromptCount);
  useEffect(()=>{
    if (captchaPromptCount>lastCaptchaPrompt.current) {
      lastCaptchaPrompt.current=captchaPromptCount;
      if (isAuthenticated && !isOffline && !showLogin) openSyncLogin(true);
    }
  },[captchaPromptCount,isAuthenticated,isOffline,showLogin,openSyncLogin]);
  const scheduleToastDismiss=useCallback(()=>{
    window.clearTimeout(toastTimer.current);
    if (feedbackMessage?.type !== 'success') return;
    toastTimer.current=window.setTimeout(()=>{
      if (!toast.current?.matches(':focus-within, :hover')) clearFeedback();
    },6500);
  },[feedbackMessage,clearFeedback]);
  useEffect(()=>{
    scheduleToastDismiss();
    return ()=>window.clearTimeout(toastTimer.current);
  },[scheduleToastDismiss]);
  const [startupComplete,setStartupComplete]=useState(false);
  useEffect(()=>{if(!isLoading) setStartupComplete(true);},[isLoading]);
  useEffect(()=>{
    if (!mobileMore) return;
    const onKeyDown=(event:KeyboardEvent)=>{ if (event.key==='Escape') setMobileMore(false); };
    const onPointerDown=(event:PointerEvent)=>{
      if (mobileNavRef.current && !mobileNavRef.current.contains(event.target as Node)) setMobileMore(false);
    };
    document.addEventListener('keydown',onKeyDown);
    document.addEventListener('pointerdown',onPointerDown);
    return ()=>{
      document.removeEventListener('keydown',onKeyDown);
      document.removeEventListener('pointerdown',onPointerDown);
    };
  },[mobileMore]);
  useEffect(()=>{
    setMobileMore(false);
    if (typeof window.scrollTo === 'function') window.scrollTo({top:0});
  },[activeScreen]);
  const appInstall=useAppInstall();
  const startWorkspace=useCallback(async()=>{
    const response=await fetch('/api/v1/workspaces',{method:'POST'}).catch(()=>null);
    if (response?.ok) await refreshData();
    navigateTo(response?.ok ? 'sources' : 'landing');
    return !!response?.ok;
  },[navigateTo,refreshData]);
  const installButton=appInstall.installed ? null : (
    <Button type="button" variant="outline" onClick={() => void appInstall.install()} leftIcon={<Download size={16} aria-hidden="true"/>}>
      Install app
    </Button>
  );
  const page=activeScreen==='landing'?'dashboard':activeScreen;
  const isHelp=page==='help' || page==='onboarding';
  const vtop=sourceReports.vtop;
  // A workspace that never used VTOP is complete without it. Only a connection that ended needs attention.
  const vtopNeedsSignIn=vtop?.status==='auth_required' || (!currentUser?.workspace && (vtop?.status==='unconfigured' ||
    (vtop?.isConfigured ?? currentUser?.vtopConnected)===false));
  const isLanding=!isHelp && page!=='not-found' && page!=='calendar' && !isAuthenticated;
  const showWorkspace=isAuthenticated && !isLanding;
  const active:ScreenId=page==='exam-detail'?'exams':page==='course-detail'?'courses':page==='assignments' || page==='quizzes'?'deadlines':
    page==='room-detail' || page==='new-deadline' || page==='invite'?'rooms':page==='onboarding'?'help':page;
  const unread=notifications.filter(item=>!item.isRead).length;
  const closeTutorial=useCallback(()=>{
    try { localStorage.setItem(TUTORIAL_KEY,'1'); } catch {}
    setTutorialStep(null);
  },[]);
  const openHelp=()=>{
    if(tutorialStep!==null) closeTutorial();
    navigateTo('help');
  };
  const startTutorial=()=>{
    navigateTo('dashboard');
    setTutorialStep(0);
  };



  const activeTutorial=showWorkspace && tutorialStep!==null ? tutorialSteps[tutorialStep] : undefined;

  const renderScreen=()=>{
    if (page==='not-found') return <div className="page"><h1>Page not found</h1><a className="link justify-self-start" href="/">Go to home</a></div>;
    if (isHelp) return <HelpScreen onStartTutorial={isAuthenticated && !vtopNeedsSignIn ? startTutorial : undefined}/>;
    if (isOffline && (!isAuthenticated || !offlinePages.includes(page))) return <div className="page">
      <div><h1>{isAuthenticated ? 'This page needs a connection' : 'No saved schedule on this device'}</h1>
        <p className="lead-sub">{isAuthenticated ? 'Your saved schedule is still available.' : 'Connect to the internet, sign in, and sync to view your schedule offline.'}</p></div>
      <Button className="justify-self-start" onClick={()=>isAuthenticated ? navigateTo('calendar') : void refreshData()}>
        {isAuthenticated ? 'Open saved calendar' : 'Check connection'}
      </Button>
    </div>;
    if (page==='calendar' && !isAuthenticated) return <div className="page">
      {isLoading && !showLogin ? <p role="status">Checking your sign-in…</p> : <>
        <h1>Sign in to view your calendar</h1>
        <Button className="justify-self-start" onClick={openLogin}>Sign in with VTOP</Button>
      </>}
    </div>;
    if (isLanding && isLoading && !showLogin) return <Loading/>;
    if (isLanding) return <LandingScreen onOpenLogin={openLogin} onStart={startWorkspace} onLinkCode={()=>setLinkCode('')} installButton={installButton}/>;
    switch (page) {
      case 'exams': return <ExamsScreen onOpenVtop={openLogin}/>;
      case 'calendar': return <CalendarScreen onReconnectVtop={openLogin}/>;
      case 'exam-detail': return <ExamDetailScreen/>;
      case 'courses': return <CoursesScreen onOpenVtop={openLogin}/>;
      case 'course-detail': return <CourseDetailScreen/>;
      case 'deadlines': return <DeadlinesScreen/>;
      case 'assignments': return <DeadlinesScreen source="lms"/>;
      case 'quizzes': return <DeadlinesScreen source="vitol"/>;
      case 'updates': return <UpdatesScreen/>;
      case 'sources': return <SourcesScreen onOpenVtop={openSyncLogin}/>;
      case 'rooms': return <RoomsScreen/>;
      case 'room-detail': return <RoomDetailScreen/>;
      case 'new-deadline': return <NewDeadlineScreen/>;
      case 'invite': return <InviteModal/>;
      case 'settings': return <SettingsScreen/>;
      default: return <DashboardScreen onOpenVtop={openLogin}/>;
    }
  };

  const badge=(id:ScreenId)=>id==='updates' && unread>0 ? {count:unread,label:`${unread} unread`}
    : id==='deadlines' && review.length>0 ? {count:review.length,label:`${review.length} to check`} : undefined;
  const count=(id:ScreenId)=>{ const mark=badge(id); return mark && <span className="count" aria-label={mark.label}>{mark.count}</span>; };
  const navLink=({id,label,icon:Icon}:NavItem)=><Go to={id} key={id} className="nav-item" aria-current={active===id?'page':undefined} data-tour-target={id} onClick={()=>setMobileMore(false)}>
    <Icon size={18} aria-hidden="true"/><span>{label}</span>{count(id)}
  </Go>;

  // Hold on a plain shell until the first workspace answer, so that the start page does not flash.
  if (!startupComplete && isLoading && page!=='not-found' && !isHelp) return <main className="main"><Loading/></main>;
  const landing=isLanding && !isLoading && !isOffline;
  const more=[...main,...tools].filter(item=>!phoneTabs.includes(item.id));
  return <div className="app" data-shell={showWorkspace || undefined} data-landing={landing || undefined} data-tutorial={activeTutorial?.id}>
    <a href="#main-content" className="skip-link">Skip to content</a>
    <InstallAppInstructions open={appInstall.showInstructions} onClose={appInstall.closeInstructions}/>
    <VtopConnectModal isOpen={showLogin} syncAll={loginTarget==='all'} onClose={()=>setLoginTarget(null)}
      onChallenge={()=>{
        setBlockedLoginTarget(loginTarget);
        setLoginTarget(null);
      }}/>
    {linkCode!==null && <LinkPhoneModal open initialCode={linkCode} replacing={isAuthenticated} onClose={()=>setLinkCode(null)} onLinked={async()=>{await refreshData();navigateTo('dashboard');}}/>}
    {feedbackMessage && <div ref={toast} className="toast" data-tone={feedbackMessage.type}
      onMouseLeave={scheduleToastDismiss}
      onBlur={event=>{
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) scheduleToastDismiss();
      }}>
      <span role={feedbackMessage.type==='error' || feedbackMessage.type==='warning' ? 'alert' : 'status'}>{feedbackMessage.text}</span>
      <button type="button" className="icon-btn" onClick={clearFeedback} aria-label="Dismiss feedback"><X size={17} aria-hidden="true"/></button>
    </div>}
    <header className="chrome ink">
      <Go to={isAuthenticated?'dashboard':'landing'} className="brand no-underline" aria-label="CATlas">
        <img src="/icons/catlas-atlas-192.png" width="28" height="28" alt=""/><span>CATlas</span>
      </Go>
      {showWorkspace && <SyncButton onReconnectVtop={openSyncLogin}/>}
      {showWorkspace && <nav className="nav" aria-label="Main navigation">{main.map(navLink)}</nav>}
      {showWorkspace && <nav className="nav" aria-label="Workspace">{tools.map(navLink)}</nav>}
      <div className="chrome-foot">
        {showWorkspace && <p>{currentUser?.portalId || (currentUser?.workspace ? 'My workspace' : currentUser?.studentId)}</p>}
        <button type="button" className="icon-btn" aria-label="Help" title="Help" aria-current={isHelp?'page':undefined} onClick={openHelp}><CircleHelp size={18} aria-hidden="true"/></button>
        <button type="button" className="icon-btn" onClick={toggleTheme} aria-label="Toggle application theme" title={theme==='dark'?'Light theme':'Dark theme'}>
          {theme==='dark'?<Sun size={18} aria-hidden="true"/>:<Moon size={18} aria-hidden="true"/>}
        </button>
        {isAuthenticated && !isOffline && <button type="button" className="icon-btn only-wide" onClick={()=>{
          if (activeTutorial) closeTutorial();
          setBlockedLoginTarget(null);
          void logout();
        }} aria-label="Log out of application" title="Sign out"><LogOut size={18} aria-hidden="true"/></button>}
      </div>
    </header>
    <main className="main" id="main-content" tabIndex={-1}>
      <div className="banners">
        <UpdateNotice busy={showLogin || !!syncJob || syncInProgress}/>
        {blockedLoginTarget && !isOffline && <aside className="notice" data-tone="warn" aria-label="VTOP sign-in">
          <p role="status"><strong>VTOP is asking for reCAPTCHA right now.</strong> That check only works on VTOP's own page. On a laptop, CATlas Connect fills in your saved sign-in there and reads VTOP once you pass the check. LMS and VITOL can be connected without VTOP.</p>
          <div className="actions">
            <Button size="sm" onClick={()=>{setBlockedLoginTarget(null);if(isAuthenticated)navigateTo('sources');else void startWorkspace();}}>See other ways to connect</Button>
            <Button size="sm" variant="outline" onClick={()=>openSyncLogin(blockedLoginTarget==='all')}>Try VTOP again</Button>
            <a className="btn" data-variant="outline" data-size="sm" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>
            <Button size="sm" variant="ghost" onClick={()=>setBlockedLoginTarget(null)}>Dismiss</Button>
          </div>
        </aside>}
        {isAuthenticated && !isOffline && vtopNeedsSignIn && !blockedLoginTarget && <aside className="notice" data-tone="warn" role="status">
          <p><strong>{vtop?.status==='auth_required' ? 'VTOP signed you out.' : 'VTOP is not connected.'}</strong> Everything saved is still here. Sign in to get new updates.</p>
          <Button size="sm" disabled={syncInProgress || !!syncJob} onClick={openLogin}>Sign in to VTOP</Button>
        </aside>}
        {isAuthenticated && isOffline && <div className="notice">
          <p role="status"><strong>You are offline.</strong> {offlineSavedAt ? `This was saved ${formatRelativeAge(offlineSavedAt)}.` : 'This is your saved data.'}</p>
          <button type="button" className="link" onClick={()=>void refreshData()}>Check connection</button>
        </div>}
      </div>
      <div key={`${page}:${selectedRoomId ?? ''}`}>{renderScreen()}</div>
      {page==='settings' && isAuthenticated && <footer className="faint mt-12 flex flex-wrap items-center justify-between gap-3">
        <span>Created by <strong>RITHIK SV</strong></span>{installButton}
      </footer>}
    </main>
    {showWorkspace && !activeTutorial && !showLogin && <ArrivalAnnouncement/>}
    {activeTutorial && tutorialStep!==null &&
      <AppTutorial step={tutorialStep} onStep={setTutorialStep} onClose={closeTutorial} onHelp={openHelp}/>}
    {showWorkspace && <nav ref={mobileNavRef} className="tabbar" aria-label="Mobile navigation">
      {mobileMore && <div className="more-sheet" role="group" aria-label="More pages">
        {more.map(navLink)}
        {!isOffline && <button type="button" className="nav-item" onClick={()=>{setMobileMore(false);void logout();}}><LogOut size={18} aria-hidden="true"/><span>Sign out</span></button>}
      </div>}
      {phoneTabs.map(id=>navLink(main.find(item=>item.id===id)!))}
      <button type="button" className="nav-item" aria-expanded={mobileMore} aria-current={more.some(item=>item.id===active)?'page':undefined} onClick={()=>setMobileMore(!mobileMore)}>
        <Menu size={18} aria-hidden="true"/><span>More</span>{!mobileMore && count('updates')}
      </button>
    </nav>}
  </div>;
}

function Loading() {
  return <div className="page" role="status" aria-busy="true">
    <span className="sr-only">Loading CATlas…</span>
    <div className="skeleton h-10 w-2/3" aria-hidden="true"/>
    <div className="skeleton h-40 w-full" aria-hidden="true"/>
    <div className="skeleton h-6 w-1/2" aria-hidden="true"/>
  </div>;
}
