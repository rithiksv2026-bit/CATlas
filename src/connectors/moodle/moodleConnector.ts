import type {CanonicalEvent,ReviewReason} from '../../domain/types.js';
import {EventNormalizer,RawAssignmentItem,RawQuizItem} from '../../adapters/normalizer.js';
import type {ISourceConnector,SourceAuthSession,SourceStatusReport,SyncOptions,SourceConnectorResult,ConnectorErrorCode,MatchedPortalCourse} from '../types.js';
import {MOODLE_HOSTS,MoodleClient,MoodleError,MoodleSession,CalendarCoverage} from './moodleClient.js';
import type {PortalAccount} from '../vtop/vtopPortalCredentials.js';
import {courseCandidates,matchCourses,matchTeacherPages,sameFacultyLabel,matchCourseSubjects,publishedTeachers,stripStaffIdentifier,combineClasses} from './matchCourses.js';
import {officialActivityUrl,type CourseMaterial} from './assessmentHtml.js';
import {eachLimit,lookahead} from '../concurrency.js';
import {computeMaterialHash} from '../../domain/crypto.js';

/** Parallel page reads per student and portal. Kept low so that one sync stays gentle on the university. */
const PORTAL_CONCURRENCY=4;

export function parsePersonalCalendar(events:unknown[],source:'lms'|'vitol',host?:string) {
  const items:Array<RawAssignmentItem & RawQuizItem>=[];
  for(const unknownEvent of events){
    const ev=unknownEvent as any;
    if(!ev || typeof ev!=='object' || !Number.isSafeInteger(ev.id))throw new MoodleError('PARSER_ERROR','University returned an invalid calendar record.');
    const module=ev.component || (ev.modulename?`mod_${ev.modulename}`:'');
    if(module !== (source==='lms'?'mod_assign':'mod_quiz'))continue;
    if(typeof ev.name!=='string' || !ev.name.trim() || !Number.isSafeInteger(ev.course?.id) || ev.course.id<=0 || !Number.isSafeInteger(ev.timestart) || ev.timestart<=0)
      throw new MoodleError('PARSER_ERROR','University returned an incomplete assessment record.');
    const date=new Date(ev.timestart*1000);
    if(!Number.isFinite(date.getTime()))throw new MoodleError('PARSER_ERROR','University returned an invalid assessment time.');
    const iso=date.toISOString();
    const courseName=[ev.course.fullname,ev.course.shortname].find(name=>typeof name==='string' && name.trim());
    const courseCode=`${ev.course.shortname || ''} ${ev.course.fullname || ''}`.match(/\b[A-Z]{2,6}\d{3,4}[A-Z]?\b/i)?.[0]?.toUpperCase() || 'UNKNOWN';
    const common={source,sourceEventId:`${source}:moodle:event:${ev.id}`,courseCode,courseName,classId:`COURSE-${ev.course.id}`};
    const activity = source === 'lms' ? 'assign' : 'quiz';
    const submissionUrl = host ? activityLink(ev.action?.url, host, activity) ?? activityLink(ev.url, host, activity) : undefined;
    const canonical = submissionUrl && host ? officialActivityUrl(submissionUrl,host,activity) : undefined;
    if(canonical) common.sourceEventId=`${source}:${host}:activity:${activity}:${new URL(canonical).searchParams.get('id')}`;
    else if(host) common.sourceEventId=`${source}:${host}:moodle:event:${ev.id}`;
    if(source==='lms'){
      if(ev.eventtype!=='due')continue;
      items.push({...common,assignmentName:ev.name,deadline:iso,submissionUrl});
    }else{
      if(!['open','close','due'].includes(ev.eventtype))continue;
      items.push({...common,quizTitle:ev.name,submissionUrl,...(ev.eventtype==='open'?{openDate:iso,opensAt:iso}:{dueDate:iso})});
    }
  }
  const merged=new Map<string,RawAssignmentItem & RawQuizItem>();
  for(const item of items) {
    const key=item.sourceEventId!;
    const previous=merged.get(key);
    if(previous && previous.classId!==item.classId) throw new MoodleError('PARSER_ERROR','Assessment identity conflicted across courses.');
    merged.set(key,{...previous,...item,submissionUrl:item.submissionUrl??previous?.submissionUrl,opensAt:item.opensAt??previous?.opensAt,openDate:item.openDate??previous?.openDate,dueDate:item.dueDate??previous?.dueDate,deadline:item.deadline??previous?.deadline});
  }
  return [...merged.values()];
}

function activityLink(raw: unknown, host: string, activity: 'assign' | 'quiz'): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw.replace(/&amp;/g, '&'), `https://${host}`);
    const id = url.searchParams.get('id');
    if (url.origin !== `https://${host}` || url.username || url.password ||
        url.pathname !== `/mod/${activity}/view.php` || !id || !/^[1-9]\d*$/.test(id)) return undefined;
    const query = new URLSearchParams({id});
    if (activity === 'assign' && url.searchParams.get('action') === 'editsubmission') query.set('action','editsubmission');
    return `${url.origin}${url.pathname}?${query}`;
  } catch {
    return undefined;
  }
}

const MATERIAL_COURSES=14, MATERIAL_LIMIT=250, PAGE_ASSIGNMENTS=40;
const moduleNumber=(event:CanonicalEvent)=>Number(event.sourceEventId.split(':').at(-1));

/** Shared Moodle protocol, isolated instance and cookie jar for each app user and source. */
export class MoodleConnector implements ISourceConnector<RawAssignmentItem & RawQuizItem> {
  readonly displayName:string;
  private session?:MoodleSession;
  private createdAt?:string;
  private lastAttemptAt?:string;
  private lastSuccessfulSyncAt?:string;
  private lastErrorMessage?:string;
  private lastErrorCode?:ConnectorErrorCode;
  private retryAfterAt?:number;
  private calendarContinuation?:CalendarCoverage;
  private status:SourceStatusReport['status']='unconfigured';
  private itemsDetected=0;
  private busy=false;
  private generation=0;
  private credentialsVerified=false;
  private matchedCourses?: MatchedPortalCourse[];
  private verifiedAssignmentIds = new Set<string>();
  // Explicitly denied or conflicting activity IDs must stay hidden across syncs and restarts.
  private blockedAssignmentIds = new Set<string>();
  private syncedSemester?: string;
  private courseMapping?: SourceStatusReport['courseMapping'];
  private calendarVerifiedAt?: string;
  private calendarAssessmentCount?: number;
  private courseAvailability?: SourceStatusReport['courseAvailability'];
  private enrolledCourseCount?: number;
  private courseCheckSemester?: string;
  host:string;
  constructor(readonly id:'lms'|'vitol'){
    this.host=MOODLE_HOSTS[id];this.displayName=id==='lms'?'Moodle LMS (Digital Assignments)':'VITOL (Online Quizzes)';
  }
  private checkCooldown() {
    if (this.retryAfterAt && this.retryAfterAt > Date.now()) {
      throw new MoodleError('RATE_LIMITED','University portal is limiting requests. Wait before retrying.',undefined,this.retryAfterAt);
    }
  }

  async authenticate(username:string,password:string,site?:string,timeout?:number){
    this.checkCooldown();
    if(this.busy)throw new MoodleError('RATE_LIMITED','A source request is already running.');
    this.busy=true;
    const generation=this.generation;
    this.lastAttemptAt=new Date().toISOString();
    try{
      const host=this.id==='vitol' && site==='vitolcc1'?MOODLE_HOSTS.vitolcc1:this.id==='vitol' && site==='vitolcc2'?MOODLE_HOSTS.vitolcc2:MOODLE_HOSTS[this.id];
      const session=await new MoodleClient(host).login(username,password,timeout);
      if(session.host!==host)throw new MoodleError('INVALID_CONFIG','University session does not belong to the selected portal.');
      if(generation!==this.generation)throw new MoodleError('AUTH_EXPIRED','Source was disconnected during login.');
      // Commit host and cookies together, only after successful login. A failed switch must never send old cookies to a new host.
      if(this.host!==host || (this.session && this.session.userId!==session.userId)){
        this.matchedCourses=undefined;this.verifiedAssignmentIds.clear();this.blockedAssignmentIds.clear();this.syncedSemester=undefined;
        this.itemsDetected=0;this.lastSuccessfulSyncAt=undefined;this.calendarContinuation=undefined;this.calendarVerifiedAt=undefined;this.calendarAssessmentCount=undefined;
      }
      this.courseMapping=undefined;this.courseAvailability=undefined;this.enrolledCourseCount=undefined;this.courseCheckSemester=undefined;this.credentialsVerified=false;
      this.host=host;this.session=session;this.createdAt=new Date().toISOString();this.status='connected';this.lastErrorMessage=undefined;this.lastErrorCode=undefined;this.retryAfterAt=undefined;
    }catch(error){if(error instanceof MoodleError && error.retryAfterAt)this.retryAfterAt=error.retryAfterAt;if(generation!==this.generation || this.session)throw error;this.lastErrorMessage=error instanceof MoodleError?error.message:'University login failed.';this.lastErrorCode=error instanceof MoodleError?error.code as ConnectorErrorCode:'PARSER_ERROR';this.status=this.lastErrorCode==='AUTH_EXPIRED'?'auth_required':'degraded';throw error;}
    finally{this.busy=false;}
  }
  async authenticatePublished(account:PortalAccount,timeout?:number){
    const allowed=this.id==='lms'?account.host===MOODLE_HOSTS.lms:/^vitolcc[12]?\.vit\.ac\.in$/.test(account.host);
    if(!allowed)throw new MoodleError('INVALID_CONFIG','VTOP account host does not match this source.');
    await this.authenticate(account.username,account.password,account.host.split('.')[0],timeout);
    if(this.host!==account.host){this.clearSession();throw new MoodleError('INVALID_CONFIG','VTOP account host does not match this source.');}
    this.credentialsVerified=true;
  }
  recordFailure(code:ConnectorErrorCode,message:string,retryAfterAt?:number){this.retryAfterAt=retryAfterAt;this.courseMapping=undefined;this.courseAvailability=undefined;this.enrolledCourseCount=undefined;this.courseCheckSemester=undefined;this.lastErrorCode=code;this.lastErrorMessage=message;this.status=code==='AUTH_EXPIRED'?'auth_required':'degraded';}
  // Internal session interface only; browser routes never accept university cookies or tokens.
  setSession(session:SourceAuthSession){
    if(session.cookies && session.csrfToken && session.authorizedId){
      this.session={host:this.host,cookies:session.cookies.split(';').map(s=>s.trim()).filter(Boolean),sesskey:session.csrfToken,userId:Number(session.authorizedId)};
      this.createdAt=session.createdAt;
    }
  }
  clearSession(){this.generation++;this.session=undefined;this.calendarContinuation=undefined;this.calendarVerifiedAt=undefined;this.calendarAssessmentCount=undefined;this.status='unconfigured';this.createdAt=undefined;this.lastSuccessfulSyncAt=undefined;this.itemsDetected=0;this.lastErrorMessage=undefined;this.lastErrorCode=undefined;this.credentialsVerified=false;this.matchedCourses=undefined;this.syncedSemester=undefined;this.verifiedAssignmentIds.clear();this.blockedAssignmentIds.clear();this.courseMapping=undefined;this.courseAvailability=undefined;this.enrolledCourseCount=undefined;this.courseCheckSemester=undefined;}
  isAssessmentBlocked(sourceEventId: string) { return this.blockedAssignmentIds.has(sourceEventId); }
  hasVerifiedAssignment(sourceEventId: string, semesterId: string) {
    return this.syncedSemester === semesterId && this.verifiedAssignmentIds.has(sourceEventId);
  }
  getSession():SourceAuthSession|undefined{return this.session?{source:this.id,cookies:this.session.cookies.join('; '),csrfToken:this.session.sesskey,authorizedId:String(this.session.userId),createdAt:this.createdAt!}:undefined;}
  getStatusReport():SourceStatusReport{return {source:this.id,displayName:this.displayName,host:this.host,credentialsVerified:this.credentialsVerified,connectionMethod:this.session?'attended_session':'unconfigured',status:this.status,isConfigured:!!this.session,lastAttemptAt:this.lastAttemptAt,lastSuccessfulSyncAt:this.lastSuccessfulSyncAt,lastErrorMessage:this.lastErrorMessage,lastErrorCode:this.lastErrorCode,retryAfterAt:this.retryAfterAt,itemsDetected:this.itemsDetected,matchedCourses:this.matchedCourses,semesterId:this.syncedSemester,courseMapping:this.courseMapping,calendarVerifiedAt:this.calendarVerifiedAt,calendarAssessmentCount:this.calendarAssessmentCount,courseAvailability:this.courseAvailability,enrolledCourseCount:this.enrolledCourseCount,courseCheckSemester:this.courseCheckSemester};}
  exportState() {
    return {session:this.getSession(),report:this.getStatusReport(),
      verifiedAssignmentIds:[...this.verifiedAssignmentIds],...(this.blockedAssignmentIds.size ? {blockedAssignmentIds:[...this.blockedAssignmentIds]} : {}),lastErrorCode:this.lastErrorCode,calendarContinuation:this.calendarContinuation};
  }
  restoreState(state: ReturnType<MoodleConnector['exportState']>) {
    const report = state.report;
    this.host = report.host;
    if (state.session) this.setSession(state.session);
    this.status = report.status;
    this.credentialsVerified = !!report.credentialsVerified;
    this.syncedSemester = report.semesterId;
    this.courseMapping=report.courseMapping;
    this.calendarVerifiedAt=report.calendarVerifiedAt;
    this.calendarAssessmentCount=report.calendarAssessmentCount;
    this.courseAvailability=report.courseAvailability;
    this.enrolledCourseCount=report.enrolledCourseCount;
    this.courseCheckSemester=report.courseCheckSemester;
    this.matchedCourses = report.matchedCourses;
    this.itemsDetected = report.itemsDetected;
    this.lastAttemptAt = report.lastAttemptAt;
    this.lastSuccessfulSyncAt = report.lastSuccessfulSyncAt;
    this.lastErrorMessage = report.lastErrorMessage;
    this.lastErrorCode = state.lastErrorCode;
    this.retryAfterAt = report.retryAfterAt;
    this.calendarContinuation = state.calendarContinuation;
    this.verifiedAssignmentIds = new Set(state.verifiedAssignmentIds);
    this.blockedAssignmentIds = new Set(state.blockedAssignmentIds ?? []);
  }
  async sync(options:SyncOptions):Promise<SourceConnectorResult<RawAssignmentItem & RawQuizItem>>{
    const fetchedAt=new Date().toISOString();this.lastAttemptAt=fetchedAt;
    const failure=(code:ConnectorErrorCode,message:string):SourceConnectorResult<RawAssignmentItem & RawQuizItem>=>{
      this.lastErrorCode=code;this.lastErrorMessage=message;this.status=!this.session && message==='Source not connected'?'unconfigured':code==='AUTH_EXPIRED'?'auth_required':'degraded';
      return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:code,errorMessage:message,sourceStatus:this.status,connectionMethod:this.session?'attended_session':'unconfigured',fetchedAt};
    };
    if(!this.session)return failure((this.lastErrorCode && this.lastErrorCode !== 'PARSER_ERROR' ? this.lastErrorCode : undefined) || 'AUTH_EXPIRED',this.lastErrorMessage || 'Source not connected');
    if(this.session.host!==this.host){this.session=undefined;return failure('AUTH_EXPIRED','University session does not match this portal. Reconnect this source.');}
    if(this.busy)return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:'RATE_LIMITED',errorMessage:'A source request is already running.',sourceStatus:this.status,connectionMethod:'attended_session',fetchedAt};
    this.busy=true;const session=this.session;
    this.courseMapping=undefined;this.courseAvailability=undefined;this.enrolledCourseCount=undefined;this.courseCheckSemester=undefined;
    try{
      this.checkCooldown();
      const client = new MoodleClient(this.host);
      const timetable = !options.semesterId || options.semesterId === options.timetable?.semesterId ? options.timetable : undefined;
      const activity=this.id==='lms'?'assign':'quiz';
      const budget=Math.min(options.deadlineAt ?? Infinity,Date.now()+95_000);
      const timeout=()=>Math.max(1,Math.min(options.timeoutMs??8000,8000,budget-Date.now()));
      let partial=false, fallback=false, unmatched=0;
      const incomplete = new Set<string>();
      const markPartial = (reason:string) => { partial=true; incomplete.add(reason); };
      const checkBudget=()=>{if(Date.now()>=budget)throw new MoodleError('NETWORK_TIMEOUT','Source synchronization exceeded its time budget.');};
      checkBudget();
      let nextCalendarPage=this.calendarContinuation;
      let items:Array<RawAssignmentItem & RawQuizItem>=[];
      let links:string[]=[];
      try {
        const coverage = {...this.calendarContinuation,partial:!!this.calendarContinuation?.afterEventId};
        const events = await client.calendar(session,timeout(),undefined,coverage);
        items = parsePersonalCalendar(events,this.id,this.host);
        if(coverage.partial)markPartial('calendar pagination is incomplete');
        nextCalendarPage=coverage.afterEventId ? coverage : undefined;
        if(!coverage.partial){
          this.calendarVerifiedAt=fetchedAt;
          this.calendarAssessmentCount=items.length;
        }
      } catch(error) {
        if (!(error instanceof MoodleError) || !['PARSER_ERROR','ENDPOINT_UNAVAILABLE'].includes(error.code)) throw error;
        fallback=true;markPartial('the portal’s limited monthly calendar was used');
        checkBudget();links=await client.htmlCalendar(session,activity,timeout());
        if(client.calendarMonthsIncomplete)markPartial('a later calendar month could not be read');
      }
      let enrolled: Awaited<ReturnType<MoodleClient['enrolledCourses']>> | undefined;
      // The personal calendar can be verified independently of enrolment and VTOP mapping.
      if (timetable) {
        try {
          enrolled = await client.enrolledCourses(session,timeout());
          this.enrolledCourseCount = enrolled.length;
          this.courseCheckSemester = timetable.semesterId;
        } catch (error) {
          if (error instanceof MoodleError && ['AUTH_EXPIRED','RATE_LIMITED','ACCESS_DENIED'].includes(error.code)) throw error;
          markPartial('the enrolled course list could not be verified');
        }
      }
      if (this.session !== session) throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
      const registrations = timetable?.registrations ?? [];
      const relevant = (enrolled ?? []).filter(course=>courseCandidates(course,registrations).length);
      // Before the first VTOP sync, keep each course's teacher so that CATlas can place these items as soon as the timetable arrives.
      const unplaced = timetable ? [] : [...new Map(items.map(item=>[item.classId,{id:Number(item.classId?.slice('COURSE-'.length)),fullname:item.courseName ?? '',teachers:undefined as string|undefined}])).values()].slice(0,12);
      const teachersUnread = new Set<number>();
      await eachLimit([...relevant,...unplaced],PORTAL_CONCURRENCY,async course => {
        if(Date.now()>=budget){markPartial('the sync time limit was reached');return;}
        try {
          course.teachers = await client.courseTeachers(session,course.id,timeout());
        } catch (error) {
          if (timetable && error instanceof MoodleError && ['AUTH_EXPIRED','RATE_LIMITED'].includes(error.code)) throw error;
          teachersUnread.add(course.id);
          if (timetable) markPartial('course instructor details could not be verified');
        }
        if (this.session !== session) throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
      });
      const matched=this.id==='lms'?matchTeacherPages(relevant,registrations,timetable?.semesterLabel):matchCourses(relevant,registrations,true);
      const subjectMatches=matchCourseSubjects(enrolled??[],registrations,timetable?.semesterLabel,this.id==='vitol');
      if(enrolled) this.courseMapping=enrolled.slice(0,50).map(course=>{
        const candidates=courseCandidates(course,registrations);
        const instructors=(course.teachers||'').split('\n').map(name=>stripStaffIdentifier(name.replace(/^Teacher:\s*/i,'').trim())).filter(Boolean).slice(0,10);
        return {title:course.fullname.slice(0,180),instructors,
          candidateCodes:[...new Set(candidates.map(row=>row.courseCode))],
          state:matched.has(course.id)?'matched':subjectMatches.has(course.id)?'course_only':!candidates.length?'no_registration':!instructors.length?'instructor_missing':'instructor_mismatch_or_ambiguous'};
      });
      const sharedCourses = new Set(relevant.filter(course => new Set((course.teachers || '').split('\n').map(t=>t.trim()).filter(Boolean)).size > 1).map(course=>course.id));
      const ambiguousModules = new Set<string>();
      const explicitConflicts = new Set<string>();
      const block = (id?:string) => { if(id){this.blockedAssignmentIds.add(id);this.verifiedAssignmentIds.delete(id);} };
      const activityVerified = new Set<string>();
      if (enrolled) this.courseAvailability = matched.size ? 'matched' : enrolled.length ? 'unmatched' : 'empty';
      // Course mapping is distinct from calendar coverage. If the authenticated
      // calendar returned no assessments with complete coverage, the deadline
      // sync is verified even while its course review identifies unmapped faculty.
      // Inspect individual activity pages to obtain official published times and completion.
      // A failed detail request does not erase a valid calendar record.
      const candidates:Array<RawAssignmentItem & RawQuizItem>= fallback
        ? links.map(submissionUrl=>{
            const date=client.calendarLinkDates.get(submissionUrl);
            // The HTML calendar supplies a day, not a proven opening or closing clock.
            const calendarDate=date ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(date)) : undefined;
            return {submissionUrl,calendarDate};
          })
        : items;
      const enriched:Array<RawAssignmentItem & RawQuizItem>=[];
      const moduleTeachers = new Map<string,string[]>();
      const moduleMatches = new Map<string, NonNullable<typeof timetable>['registrations'][number]>();
      const activityPages=candidates.slice(0,60);
      const readActivity=lookahead(activityPages,PORTAL_CONCURRENCY,candidate=>{
        const url=candidate.submissionUrl && officialActivityUrl(candidate.submissionUrl,this.host,activity);
        return url && Date.now()<budget ? client.activity(session,url,activity,timeout()) : undefined;
      });
      for(const [position,candidate] of activityPages.entries()) {
        if(this.session!==session)throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
        if(Date.now()>=budget){markPartial('the sync time limit was reached');if(!fallback)enriched.push(candidate);continue;}
        const url=candidate.submissionUrl && officialActivityUrl(candidate.submissionUrl,this.host,activity);
        if(!url){if(!fallback)enriched.push(candidate);markPartial('some assessment links could not be verified');continue;}
        try {
          const details=await (readActivity(position) ?? client.activity(session,url,activity,timeout()));
          if (candidate.classId && candidate.classId!==`COURSE-${details.courseId}`) {
            markPartial('an assessment course identity conflicted with the calendar');
            block(candidate.sourceEventId);
            continue;
          }
          const courseCode=details.courseName.match(/\b[A-Z]{2,6}\d{3,4}[A-Z]?\b/i)?.[0]?.toUpperCase() || candidate.courseCode || 'UNKNOWN';
          const moduleId = new URL(url).searchParams.get('id')!;
          const item={...candidate,source:this.id,sourceEventId:`${this.id}:${this.host}:activity:${activity}:${moduleId}`,courseCode,courseName:details.courseName,classId:`COURSE-${details.courseId}`,submissionUrl:candidate.submissionUrl,isCompleted:details.isCompleted,
            ...(this.id==='lms'?{assignmentName:details.title,deadline:details.deadline??candidate.deadline}:{quizTitle:details.title,opensAt:details.opensAt??candidate.opensAt,dueDate:details.deadline??candidate.dueDate})};
          if(this.id==='lms'?!item.deadline:!item.opensAt&&!item.dueDate)markPartial('some assessment times were not published');
          else item.calendarDate=undefined;
          enriched.push(item);
          const enrolledCourse = relevant.find(course=>course.id===details.courseId);
          if(this.id==='vitol' && enrolledCourse && subjectMatches.has(details.courseId)){
            const facultyLabel=/\bFaculty\s+Name\s*:\s*(.{1,180})$/i.exec(details.title)?.[1];
            const facultyNames=facultyLabel?.split(/\s*[/;]\s*/).filter(Boolean);
            if(facultyNames?.length){
              moduleTeachers.set(item.sourceEventId,facultyNames);
              const registration=matchCourses([{...enrolledCourse,teachers:facultyNames.join('\n')}],registrations,true).get(details.courseId);
              if(registration)moduleMatches.set(item.sourceEventId,registration);
            }
          }
          if (enrolledCourse && (!matched.has(details.courseId) || sharedCourses.has(details.courseId))) {
            const teachers = await client.activityTeacher(session,details.courseId,moduleId,timeout()).catch(error=>{
              if (error instanceof MoodleError && ['AUTH_EXPIRED','RATE_LIMITED'].includes(error.code)) throw error;
              return undefined;
            });
            if (teachers) {
              moduleTeachers.set(item.sourceEventId,publishedTeachers(teachers));
              const registration = matchCourses([{...enrolledCourse,teachers}],registrations,true).get(details.courseId);
              if (registration) moduleMatches.set(item.sourceEventId,registration);
              else if ((enrolledCourse.teachers || '').split('\n').some(name=>sameFacultyLabel(name,teachers))) {
                // A known different instructor is contrary evidence; a generic heading is not.
                // It is never shown as the student's, but the student is asked: portals spell names in other ways.
                explicitConflicts.add(item.sourceEventId);this.verifiedAssignmentIds.delete(item.sourceEventId);
              }
            }
            if (!moduleMatches.has(item.sourceEventId) && sharedCourses.has(details.courseId)) {
              ambiguousModules.add(item.sourceEventId);
            }
          }
          if (!explicitConflicts.has(item.sourceEventId)) activityVerified.add(item.sourceEventId);
        } catch(error) {
          if (error instanceof MoodleError && error.code === 'AUTH_EXPIRED') throw error;
          if (error instanceof MoodleError && error.code === 'ACCESS_DENIED') {
            block(candidate.sourceEventId ?? (url ? `${this.id}:${this.host}:activity:${activity}:${new URL(url).searchParams.get('id')}` : undefined));
            markPartial('the portal denied access to an assessment');
            continue;
          }
          if (error instanceof MoodleError && error.code === 'RATE_LIMITED') {
            markPartial('the portal temporarily limited assessment requests');
            this.retryAfterAt=error.retryAfterAt;
            if (!fallback) enriched.push(...candidates.slice(candidates.indexOf(candidate)));
            break;
          }
          markPartial('some assessment details could not be read');
          if(!fallback)enriched.push(candidate);
        }
      }
      if(candidates.length>60 && enriched.length < candidates.length){markPartial('the safe assessment request limit was reached');if(!fallback)enriched.push(...candidates.slice(60));}
      // Unknown faculty metadata is not a denial. A successfully opened personal
      // assessment may repair a prior false block; an explicit conflict never can.
      if(fallback&&links.length&&!enriched.length)markPartial('calendar links could not be verified');
      const eligible = enriched.filter(item => {
        const id = item.sourceEventId;
        if (id && (activityVerified.has(id) || explicitConflicts.has(id))) this.blockedAssignmentIds.delete(id);
        if (id && this.blockedAssignmentIds.has(id)) {markPartial('unverified assessments were excluded');return false;}
        if (id && sharedCourses.has(Number(item.classId?.slice('COURSE-'.length))) && !moduleMatches.has(id)) {
          ambiguousModules.add(id);
        }
        return true;
      });
      const unique = new Map(eligible.map(item=>[item.sourceEventId,item]));
      items=[...unique.values()];
      if(this.session!==session)return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:'AUTH_EXPIRED',errorMessage:'Source was disconnected during synchronization.',sourceStatus:this.status,connectionMethod:'unconfigured',fetchedAt};
      const normalizedEvents=items.map((raw): CanonicalEvent=>{
        const event=this.id==='lms'?EventNormalizer.normalizeAssignment(raw,options.studentId,fetchedAt):EventNormalizer.normalizeQuiz(raw,options.studentId,fetchedAt);
        const id=raw.sourceEventId!;
        const courseId=Number(raw.classId?.slice('COURSE-'.length));
        const course=relevant.find(c=>c.id===courseId);
        const registration=moduleMatches.get(id) ?? (ambiguousModules.has(id)||explicitConflicts.has(id)?undefined:matched.get(courseId));
        // VITOL's authenticated personal calendar is authoritative for discovery,
        // even if a separate timetable cannot classify its quizzes. LMS requires
        // positive activity evidence for a shared/unknown faculty assignment and
        // does not promote unrelated or known wrong-faculty courses.
        const courseFacultyUnknown = !course?.teachers?.trim() || sharedCourses.has(courseId);
        const personalCalendarVerified = !!registration || (this.id==='vitol'
          ? !fallback || activityVerified.has(id)
          : activityVerified.has(id) && (!timetable || (!!course && (courseFacultyUnknown || matched.has(courseId)))));
        const shell=enrolled?.find(c=>c.id===courseId) ?? unplaced.find(c=>c.id===courseId);
        const teachers=moduleTeachers.get(id) ?? publishedTeachers(shell?.teachers);
        const portalCourse={key:`${this.host}/${courseId}`,title:(shell?.fullname || raw.courseName || event.courseCode).slice(0,300),teachers};
        // VITOL often publishes no teacher. The course and the current term then have to identify one registered subject.
        const termCode=this.id==='vitol' && !explicitConflicts.has(id) && !teachers.length && !teachersUnread.has(courseId) ? subjectMatches.get(courseId) : undefined;
        const placed=registration ?? (termCode ? combineClasses(registrations.filter(row=>row.courseCode===termCode)) : undefined);
        if(placed)return {...event,...placed,semesterId:timetable?.semesterId,semesterVerification:'verified',personalCalendarVerified,portalCourse,matchedBy:registration?'teacher':'term'};
        unmatched++;
        const reviewReason:ReviewReason=!timetable?'no_timetable':!enrolled||teachersUnread.has(courseId)?'unchecked':!course?'not_in_timetable'
          :explicitConflicts.has(id)?'teacher_differs':!teachers.length||(ambiguousModules.has(id)&&!moduleTeachers.has(id))?'teacher_missing':'teacher_differs';
        return {...event,semesterVerification:'unverified',personalCalendarVerified,portalCourse,reviewReason};
      });
      if(this.id==='lms'){
        const found=new Map<number,CourseMaterial[]>();
        // Assignments were read by now. A course page that fails must not lose them.
        let stopped=false;
        await eachLimit(relevant.slice(0,MATERIAL_COURSES),PORTAL_CONCURRENCY,async course=>{
          if(stopped)return;
          if(Date.now()>=budget){markPartial('the sync time limit was reached');return;}
          try{found.set(course.id,await client.materials(session,course.id,timeout()));}
          catch(error){
            if(error instanceof MoodleError && ['AUTH_EXPIRED','RATE_LIMITED'].includes(error.code))stopped=true;
            if(error instanceof MoodleError && error.code==='RATE_LIMITED')this.retryAfterAt=error.retryAfterAt;
            markPartial('some course pages could not be read');
          }
        });
        if(this.session!==session)throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
        if(client.sectionsIncomplete)markPartial('some course pages could not be read');
        // The calendar lists only dated work. What a teacher posts without a date, or hides from it, is on the course page alone.
        const listed=new Set(normalizedEvents.map(event=>event.sourceEventId));
        const unlisted=relevant.flatMap(course=>{
          const shared=sharedCourses.has(course.id), own=publishedTeachers(course.teachers);
          return (found.get(course.id)??[]).flatMap(item=>{
            const sourceEventId=`lms:${this.host}:activity:assign:${item.moduleId}`;
            if(item.type!=='assign' || listed.has(sourceEventId) || this.blockedAssignmentIds.has(sourceEventId))return [];
            const named=shared && item.sectionTeacher ? own.find(name=>sameFacultyLabel(name,item.sectionTeacher!)) : undefined;
            const registration=shared ? named ? matchCourses([{...course,teachers:named}],registrations,true).get(course.id) : undefined : matched.get(course.id);
            // A section that carries another teacher's name is not the student's. Anything unclear is asked about.
            return named && !registration ? [] : [{item,course,sourceEventId,registration,teachers:named?[named]:own}];
          });
        }).sort((a,b)=>Number(b.item.moduleId)-Number(a.item.moduleId)).slice(0,PAGE_ASSIGNMENTS);
        await eachLimit(unlisted,PORTAL_CONCURRENCY,async ({item,course,sourceEventId,registration,teachers})=>{
          if(stopped)return;
          if(Date.now()>=budget){markPartial('the sync time limit was reached');return;}
          const submissionUrl=`https://${this.host}/mod/assign/view.php?id=${item.moduleId}`;
          try{
            const details=await client.activity(session,submissionUrl,'assign',timeout());
            // Work that is over or handed in long ago is not news.
            if(details.courseId!==course.id || (details.deadline ? Date.parse(details.deadline)<Date.now() : details.isCompleted))return;
            const courseCode=registration?.courseCode ?? course.fullname.match(/[A-Z]{2,6}\d{3,4}[A-Z]?/i)?.[0]?.toUpperCase() ?? 'UNKNOWN';
            const raw={source:'lms' as const,sourceEventId,courseCode,courseName:course.fullname,classId:`COURSE-${course.id}`,submissionUrl,isCompleted:details.isCompleted,assignmentName:details.title,deadline:details.deadline} as RawAssignmentItem & RawQuizItem;
            items.push(raw);
            const event={...EventNormalizer.normalizeAssignment(raw,options.studentId,fetchedAt),personalCalendarVerified:!!registration,portalCourse:{key:`${this.host}/${course.id}`,title:course.fullname.slice(0,300),teachers}};
            normalizedEvents.push(registration ? {...event,...registration,semesterId:timetable?.semesterId,semesterVerification:'verified',matchedBy:'teacher'}
              : {...event,semesterVerification:'unverified',reviewReason:teachersUnread.has(course.id)?'unchecked':!teachers.length||sharedCourses.has(course.id)?'teacher_missing':'teacher_differs'});
          }catch(error){
            if(error instanceof MoodleError && error.code==='ACCESS_DENIED')return;
            if(error instanceof MoodleError && ['AUTH_EXPIRED','RATE_LIMITED'].includes(error.code))stopped=true;
            if(error instanceof MoodleError && error.code==='RATE_LIMITED')this.retryAfterAt=error.retryAfterAt;
            markPartial('some assessment details could not be read');
          }
        });
        if(this.session!==session)throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
        const materials=relevant.flatMap(course=>(found.get(course.id)??[]).filter(material=>material.type!=='assign').flatMap((material):CanonicalEvent[]=>{
          const teachers=publishedTeachers(course.teachers);
          const named=material.sectionTeacher && teachers.find(name=>sameFacultyLabel(name,material.sectionTeacher!));
          // On a shared page only a section that carries a teacher's name says whose material it is.
          const own=sharedCourses.has(course.id) && named ? [stripStaffIdentifier(named)] : teachers;
          const registration=sharedCourses.has(course.id)
            ? named ? matchCourses([{...course,teachers:own.join('\n')}],registrations,true).get(course.id) : undefined
            : matched.get(course.id);
          const event=EventNormalizer.normalizeMaterial({sourceEventId:`lms:${this.host}:material:${material.moduleId}`,title:material.title,
            courseCode:course.fullname.match(/\b[A-Z]{2,6}\d{3,4}[A-Z]?\b/i)?.[0]?.toUpperCase() || 'UNKNOWN',courseTitle:course.fullname.slice(0,300),
            classId:`COURSE-${course.id}`,url:`https://${this.host}/mod/${material.type}/view.php?id=${material.moduleId}`},options.studentId,fetchedAt);
          const portalCourse={key:`${this.host}/${course.id}`,title:course.fullname.slice(0,300),teachers:own};
          // Reported only so that a copy saved earlier is hidden. ChangeDetector never saves a new one.
          if(material.locked)return [{...event,status:'cancelled',materialHash:computeMaterialHash({status:'cancelled'}),semesterVerification:'unverified',personalCalendarVerified:false,portalCourse}];
          if(registration)return [{...event,...registration,semesterId:timetable?.semesterId,semesterVerification:'verified',personalCalendarVerified:true,portalCourse,matchedBy:'teacher'}];
          const reviewReason:ReviewReason=teachersUnread.has(course.id)?'unchecked':!teachers.length||(sharedCourses.has(course.id)&&!named)?'teacher_missing':'teacher_differs';
          return [{...event,semesterVerification:'unverified',personalCalendarVerified:false,portalCourse,reviewReason}];
        }));
        // Moodle numbers modules in the order they were added, so the newest stay when there are too many.
        normalizedEvents.push(...materials.sort((a,b)=>Number(a.status==='cancelled')-Number(b.status==='cancelled')||moduleNumber(b)-moduleNumber(a)).slice(0,MATERIAL_LIMIT));
      }
      if(timetable?.semesterId && timetable.semesterId!==this.syncedSemester)this.matchedCourses=undefined;
      if(enrolled && !partial) this.matchedCourses=[...matched].map(([id,registration])=>({...registration,url:`https://${this.host}/course/view.php?id=${id}`}));
      else if(matched.size) this.matchedCourses=[...matched].map(([id,registration])=>({...registration,url:`https://${this.host}/course/view.php?id=${id}`}));
      this.calendarContinuation=nextCalendarPage;
      if(timetable?.semesterId && timetable.semesterId !== this.syncedSemester)this.verifiedAssignmentIds.clear();
      this.syncedSemester=timetable?.semesterId ?? this.syncedSemester;
      for(const event of normalizedEvents)if(event.semesterVerification==='verified')this.verifiedAssignmentIds.add(event.sourceEventId);
      if(!partial){this.lastSuccessfulSyncAt=new Date().toISOString();this.retryAfterAt=undefined;}
      this.lastErrorMessage=partial ? 'Connected; partial sync: '+[...incomplete].join('; ')+'. Previously verified records are retained.' : undefined;
      if(process.env.VERCEL==='1' && partial)console.info(JSON.stringify({event:'moodle_partial_sync',source:this.id,reasons:[...incomplete],calendarFallback:fallback,calendarCount:candidates.length,enrolledCount:enrolled?.length,matchedCount:matched.size,unmatchedCount:unmatched,mappingStates:this.courseMapping?.reduce((counts,course)=>({...counts,[course.state]:(counts[course.state]??0)+1}),{} as Record<string,number>)}));
      // Items waiting for the student's review were read correctly. They are not a sync problem.
      this.lastErrorCode=undefined;
      this.status=partial?'degraded':'live_synced';this.itemsDetected=items.length;
      return {source:this.id,success:true,items,normalizedEvents,isPartial:partial,sourceStatus:this.status,connectionMethod:'attended_session',fetchedAt};
    }catch(error){
      if(this.session!==session)return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:'AUTH_EXPIRED',errorMessage:'Source was disconnected during synchronization.',sourceStatus:this.status,connectionMethod:'unconfigured',fetchedAt};
      this.courseMapping=undefined;this.courseAvailability=undefined;this.enrolledCourseCount=undefined;this.courseCheckSemester=undefined;
      const code=error instanceof MoodleError?error.code as ConnectorErrorCode:'PARSER_ERROR';
      const message=error instanceof MoodleError?error.message:'University assessment response could not be verified.';
      if(error instanceof MoodleError && error.retryAfterAt) this.retryAfterAt=error.retryAfterAt;
      if(code==='AUTH_EXPIRED')this.session=undefined;
      const result=failure(code,message);if(code==='AUTH_EXPIRED'){this.status='auth_required';result.sourceStatus='auth_required';}return result;
    }finally{this.busy=false;}
  }
}
