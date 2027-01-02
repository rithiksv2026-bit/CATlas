import {
  CanonicalEvent,
  EventFieldChange,
  EventVersion,
} from '../domain/types.js';
import { AcademicEventRepository } from '../persistence/repository.js';
import { NotificationGenerator } from './notificationGenerator.js';
import {computeMaterialHash} from '../domain/crypto.js';

export interface DiffResult {
  hasChanged: boolean;
  isNew: boolean;
  previousVersion?: number;
  newVersion: number;
  fieldChanges: EventFieldChange[];
  event: CanonicalEvent;
}

export interface SyncOutcome {
  source: string;
  itemsProcessed: number;
  itemsAdded: number;
  itemsUpdated: number;
  itemsUnaltered: number;
  notificationsGenerated: number;
  diffs: DiffResult[];
}

/**
 * Change Detection & Conservative Deletion Engine.
 * 
 * CORE RULES:
 * 1. Missing rows / partial DOM / failed fetches NEVER trigger cancellations.
 * 2. An event is ONLY marked cancelled on explicit verified upstream cancellation notices.
 * 3. Out-of-order snapshots with older verification timestamps are discarded.
 * 4. Material diffs generate versioned history and idempotent notifications.
 */
export class ChangeDetector {
  constructor(
    private repository: AcademicEventRepository,
    private notificationGenerator: NotificationGenerator
  ) {}

  /**
   * Evaluates an incoming normalized canonical event against stored state.
   */
  public processEvent(incoming: CanonicalEvent): DiffResult {
    const existing = this.repository.getBySourceEventId(incoming.sourceEventId, incoming.ownerUserId);

    // Case 1: Brand New Event
    if (!existing) {
      incoming.currentVersion = 1;
      this.repository.saveEvent(incoming);

      const versionRecord: EventVersion = {
        id: crypto.randomUUID(),
        eventId: incoming.id,
        versionNumber: 1,
        materialHash: incoming.materialHash,
        snapshot: { ...incoming },
        changeSummary: `Initial verified publication of ${incoming.title}`,
        recordedAt: incoming.lastVerifiedAt,
      };
      this.repository.saveVersion(versionRecord);

      // Course material is announced once for each course, after the whole batch.
      if (incoming.kind !== 'material') this.notificationGenerator.notifyNewEvent(incoming);

      return {
        hasChanged: true,
        isNew: true,
        newVersion: 1,
        fieldChanges: [],
        event: incoming,
      };
    }

    // Case 2: Out-of-Order Snapshot Check
    // If incoming verification time is strictly older than existing recorded verification, reject to prevent stale overwrites.
    const incomingTime = new Date(incoming.lastVerifiedAt).getTime();
    const existingTime = new Date(existing.lastVerifiedAt).getTime();
    if (incomingTime < existingTime) {
      return {
        hasChanged: false,
        isNew: false,
        previousVersion: existing.currentVersion,
        newVersion: existing.currentVersion,
        fieldChanges: [],
        event: existing,
      };
    }

    if ((incoming.origin === 'lms' || incoming.origin === 'vitol') &&
        incoming.semesterVerification === 'unverified' && existing.semesterId &&
        (incoming.personalCalendarVerified!==true || incoming.reviewReason==='no_timetable' || incoming.reviewReason==='unchecked')) {
      // The same official activity can reappear while VTOP is unavailable.
      incoming = {...incoming, semesterId: existing.semesterId, semesterVerification: existing.semesterVerification,
        courseCode: existing.courseCode, courseTitle: existing.courseTitle, classId: existing.classId, faculty: existing.faculty, matchedBy: existing.matchedBy,
        ...(existing.semesterVerification==='verified' ? {reviewReason:undefined} : {})};
    }

    // Calendar-only results cannot establish that a completed assessment was reopened.
    if ((incoming.origin==='lms' || incoming.origin==='vitol') &&
        (!incoming.semesterId || !existing.semesterId || incoming.semesterId===existing.semesterId)) {
      incoming={...incoming,
        status:incoming.completionVerified===false && existing.status==='completed'?'completed':incoming.status,
        completionVerified:incoming.completionVerified===false?existing.completionVerified:incoming.completionVerified,
        startsOn:incoming.startsOn??(incoming.calendarDate ? undefined : existing.startsOn),
        startsAt:incoming.calendarDate ? undefined : incoming.startsOn && incoming.startsOn!==existing.startsOn?incoming.startsAt:incoming.startsAt??existing.startsAt,
        dueAt:incoming.dueAt??(incoming.calendarDate ? undefined : existing.dueAt),
        calendarDate:incoming.calendarDate??(!incoming.dueAt&&!incoming.startsOn ? existing.calendarDate : undefined),
        submissionUrl:incoming.submissionUrl??existing.submissionUrl,
      };
      incoming.materialHash=computeMaterialHash(incoming);
    }

    const restoredFromMissing = existing.status === 'unconfirmed_missing' && incoming.status === 'scheduled';
    const comparableExistingHash = restoredFromMissing
      ? computeMaterialHash({ ...existing, status: 'scheduled' })
      : existing.materialHash;

    // Evidence from the student's own signed-in page is not lost when the server later reads the same record.
    if (existing.via && !incoming.via) incoming = {...incoming, via: existing.via};

    // Case 3: Identity matches, compare Material Hash
    if (comparableExistingHash === incoming.materialHash) {
      // No material change. Update last verified timestamp only.
      existing.lastVerifiedAt = incoming.lastVerifiedAt;
      existing.examSession = incoming.examSession;
      existing.title = incoming.title;
      existing.via = incoming.via;
      if (incoming.origin === 'vtop') {
        existing.faculty = incoming.faculty ?? existing.faculty;
        existing.slot = incoming.slot ?? existing.slot;
      }
      existing.completionVerified = incoming.completionVerified;
      if (incoming.origin === 'lms' || incoming.origin === 'vitol') {
        existing.semesterId = incoming.semesterId;
        existing.semesterVerification = incoming.semesterVerification;
        existing.personalCalendarVerified = incoming.personalCalendarVerified;
        existing.calendarDate = incoming.calendarDate;
        existing.courseCode = incoming.courseCode;
        existing.courseTitle = incoming.courseTitle;
        existing.classId = incoming.classId;
        existing.faculty = incoming.faculty;
        existing.submissionUrl = incoming.submissionUrl;
        existing.portalCourse = incoming.portalCourse ?? existing.portalCourse;
        existing.matchedBy = incoming.matchedBy;
        existing.reviewReason = incoming.reviewReason;
      }
      // If it was previously unconfirmed missing, restore scheduled
      if (restoredFromMissing) {
        existing.status = 'scheduled';
        existing.materialHash = incoming.materialHash;
      }
      this.repository.saveEvent(existing);

      return {
        hasChanged: false,
        isNew: false,
        previousVersion: existing.currentVersion,
        newVersion: existing.currentVersion,
        fieldChanges: [],
        event: existing,
      };
    }

    // Case 4: Material Change Detected!
    const newVersionNumber = existing.currentVersion + 1;
    const versionId = crypto.randomUUID();
    const fieldChanges: EventFieldChange[] = [];
    const changeSummaries: string[] = [];

    // Diff individual material fields
    this.diffField(fieldChanges, versionId, existing.id, 'startsOn', existing.startsOn, incoming.startsOn, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'startsAt', existing.startsAt, incoming.startsAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'endsAt', existing.endsAt, incoming.endsAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'reportingAt', existing.reportingAt, incoming.reportingAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'dueAt', existing.dueAt, incoming.dueAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'calendarDate', existing.calendarDate, incoming.calendarDate, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'venue', existing.venue, incoming.venue, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'seatLocation', existing.seatLocation, incoming.seatLocation, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'seatNo', existing.seatNo, incoming.seatNo, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'status', existing.status, incoming.status, changeSummaries);

    // Merge incoming into updated event
    const updatedEvent: CanonicalEvent = {
      ...existing,
      ...incoming,
      id: existing.id, // Preserve immutable internal UUID
      currentVersion: newVersionNumber,
      createdAt: existing.createdAt, // Preserve creation timestamp
    };

    this.repository.saveEvent(updatedEvent);
    // Course material only changes between open and locked, which is not news.
    if (updatedEvent.kind !== 'material') this.repository.saveFieldChanges(fieldChanges);

    const versionRecord: EventVersion = {
      id: versionId,
      eventId: updatedEvent.id,
      versionNumber: newVersionNumber,
      materialHash: updatedEvent.materialHash,
      snapshot: { ...updatedEvent },
      changeSummary: changeSummaries.join('; ') || 'Material details updated',
      recordedAt: updatedEvent.lastVerifiedAt,
    };
    this.repository.saveVersion(versionRecord);

    // Generate notifications for changed event
    if (updatedEvent.kind !== 'material') this.notificationGenerator.notifyChangedEvent(updatedEvent, existing, fieldChanges);

    return {
      hasChanged: true,
      isNew: false,
      previousVersion: existing.currentVersion,
      newVersion: newVersionNumber,
      fieldChanges,
      event: updatedEvent,
    };
  }

  /**
   * Process a complete batch of items from an upstream source.
   * Handles conservative deletion: missing items are NEVER cancelled!
   */
  public processBatch(
    source: string,
    incomingEvents: CanonicalEvent[],
    isPartial: boolean = false,
    fetchFailed: boolean = false,
    errorMessage?: string
  ): SyncOutcome {
    const origin = incomingEvents[0]?.origin || (source as any);

    // If fetch failed completely:
    if (fetchFailed) {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'error',
        lastErrorMessage: errorMessage || 'Network or parser failure during sync attempt',
      });
      // CRITICAL: 0 events altered or cancelled!
      return {
        source,
        itemsProcessed: 0,
        itemsAdded: 0,
        itemsUpdated: 0,
        itemsUnaltered: 0,
        notificationsGenerated: 0,
        diffs: [],
      };
    }

    // If response was flagged partial:
    if (isPartial) {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'partial',
        lastErrorMessage: 'Partial upstream response: conservative deletion lock active',
      });
    } else {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'synced',
        lastSuccessfulSyncAt: new Date().toISOString(),
      });
    }

    let itemsAdded = 0;
    let itemsUpdated = 0;
    let itemsUnaltered = 0;
    const diffs: DiffResult[] = [];
    const seenSourceIds = new Set<string>();
    const scopeKey=(event:CanonicalEvent)=>JSON.stringify([event.origin,event.ownerUserId,event.semesterId??null]);
    const latestByScope=new Map<string,number>();

    // Course material that the portal locks for this student only matters when an earlier sync saved it.
    incomingEvents = incomingEvents.filter(ev => ev.kind !== 'material' || ev.status !== 'cancelled' || this.repository.getBySourceEventId(ev.sourceEventId, ev.ownerUserId));

    const isNews = this.newsFilter(incomingEvents);
    const uploads = new Map<string, CanonicalEvent[]>();

    for (const ev of incomingEvents) {
      if (isNews(ev)) ev.arrivedAt = new Date().toISOString();
      const scope=scopeKey(ev),time=Date.parse(ev.lastVerifiedAt);
      if(Number.isFinite(time))latestByScope.set(scope,Math.max(latestByScope.get(scope)??-Infinity,time));
      seenSourceIds.add(JSON.stringify([scope,ev.sourceEventId]));
      const diff = this.processEvent(ev);
      diffs.push(diff);
      if (diff.isNew && ev.kind === 'material' && ev.arrivedAt && ev.semesterVerification === 'verified') {
        const key = ev.portalCourse?.key ?? ev.classId;
        uploads.set(key, [...uploads.get(key) ?? [], ev]);
      }
      if (diff.isNew) itemsAdded++;
      else if (diff.hasChanged) itemsUpdated++;
      else itemsUnaltered++;
    }

    for (const items of uploads.values()) this.notificationGenerator.notifyUploads(items);

    // Conservative missing row handling:
    // If a full scan completed successfully, check if any previously scheduled event for this source was absent.
    // Under NO circumstances is it marked cancelled! We mark it 'unconfirmed_missing' to signal stale data to UI.
    if (!isPartial && incomingEvents.length > 0) {
      const allEvents = this.repository.getAllEvents();
      for (const ev of allEvents) {
        if (
          ev.origin === origin &&
          latestByScope.has(scopeKey(ev)) &&
          Date.parse(ev.lastVerifiedAt) <= latestByScope.get(scopeKey(ev))! &&
          // Moodle calendars are time-bounded and action-filtered, not a full inventory.
          // Absence from one of those responses is not evidence of a missing assessment.
          ev.origin === 'vtop' &&
          ev.status === 'scheduled' &&
          !seenSourceIds.has(JSON.stringify([scopeKey(ev),ev.sourceEventId]))
        ) {
          ev.status = 'unconfirmed_missing';
          ev.materialHash = computeMaterialHash(ev);
          this.repository.saveEvent(ev);
        }
      }
    }

    return {
      source,
      itemsProcessed: incomingEvents.length,
      itemsAdded,
      itemsUpdated,
      itemsUnaltered,
      notificationsGenerated: itemsAdded + itemsUpdated,
      diffs,
    };
  }

  /**
   * Moodle does not say when something was uploaded. The first read of a portal is therefore the starting point:
   * only what appears after it is news. In a course that CATlas starts to read later, an item is news
   * when Moodle numbered it after everything already known.
   */
  private newsFilter(incoming: CanonicalEvent[]): (event: CanonicalEvent) => boolean {
    const owner = incoming[0]?.ownerUserId;
    if (!incoming.some(event => event.origin === 'lms' || event.origin === 'vitol')) return () => false;
    const saved = this.repository.getAllEvents(owner).filter(event => event.origin === 'lms' || event.origin === 'vitol');
    const known = new Set(saved.map(event => event.sourceEventId));
    const materials = saved.filter(event => event.kind === 'material');
    const courses = new Set(materials.map(event => event.portalCourse?.key));
    // CATlas did not read these kinds at first, so older ones on a known course are not news.
    const laterKind = (event: CanonicalEvent) => !/\/mod\/(?:resource|folder|url|page|book)\//.test(event.submissionUrl ?? '');
    const number = (event: CanonicalEvent) => Number(event.sourceEventId.split(':').at(-1));
    const latest = Math.max(0, ...materials.map(number));
    return event => {
      if (known.has(event.sourceEventId)) return false;
      if (event.kind !== 'material') return saved.some(item => item.origin === event.origin);
      return materials.length > 0 && ((courses.has(event.portalCourse?.key) && !laterKind(event)) || number(event) > latest);
    };
  }

  private diffField(
    changes: EventFieldChange[],
    versionId: string,
    eventId: string,
    fieldName: string,
    oldVal: string | undefined | null,
    newVal: string | undefined | null,
    summaries: string[]
  ): void {
    const o = oldVal || null;
    const n = newVal || null;
    if (o !== n) {
      changes.push({
        id: crypto.randomUUID(),
        versionId,
        eventId,
        fieldName,
        oldValue: o,
        newValue: n,
        detectedAt: new Date().toISOString(),
      });
      summaries.push(`${fieldName}: '${o || 'none'}' -> '${n || 'none'}'`);
    }
  }
}
