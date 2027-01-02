import React, { useState } from 'react';
import { Bell, CalendarDays, Check, CheckCheck, ClipboardCheck, ClipboardList, ExternalLink, FileText, ListChecks } from 'lucide-react';
import { usePhone } from '../components/Phone.js';
import { useApp } from '../context/AppContext.js';
import { Button } from '../components/Button.js';
import { Go } from '../components/Go.js';
import { DiffViewer } from '../components/DiffViewer.js';
import { formatIstDateTime, formatRelativeAge, safeHref } from '../format.js';
import { dayDistance, istDay } from '../timeline.js';

type NotificationFilter = 'all' | 'uploads' | 'rescheduled' | 'seating' | 'deadline' | 'system';
type DayGroup = 'Today' | 'Yesterday' | 'Earlier';

const FILTERS: ReadonlyArray<[NotificationFilter, string]> = [
  ['all', 'All types'],
  ['uploads', 'Uploads'],
  ['rescheduled', 'Rescheduled'],
  ['seating', 'Seating'],
  ['deadline', 'Deadlines'],
  ['system', 'System'],
];

const DAY_GROUPS: ReadonlyArray<DayGroup> = ['Today', 'Yesterday', 'Earlier'];

function dayBucket(createdAt: string): DayGroup {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return 'Earlier';
  const diff = dayDistance(istDay(ts));
  return diff >= 0 ? 'Today' : diff === -1 ? 'Yesterday' : 'Earlier';
}

export const UpdatesScreen: React.FC = () => {
  const {
    notifications,
    changes,
    events,
    materials = [],
    markNotificationRead,
    markAllNotificationsRead,
  } = useApp();
  const [activeFilter, setActiveFilter] = useState<NotificationFilter>('all');
  const [showHistory, setShowHistory] = useState(false);
  const phone = usePhone();
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const filteredNotifications = notifications.filter((notif) => {
    if (notif.isRead !== showHistory) return false;
    if (activeFilter === 'all') return true;
    if (activeFilter === 'uploads') return notif.notificationType === 'new_event' && materials.some(item => item.id === notif.eventId);
    if (activeFilter === 'rescheduled') return notif.notificationType === 'schedule_changed' || notif.notificationType === 'event_cancelled';
    if (activeFilter === 'seating') return notif.notificationType === 'seating_allotted';
    if (activeFilter === 'deadline') return ['deadline_moved', 'new_event', 'planner_due', 'planner_rescheduled'].includes(notif.notificationType);
    if (activeFilter === 'system') return notif.notificationType === 'source_health_alert';
    return true;
  });

  const grouped = DAY_GROUPS
    .map(label => ({label, items: filteredNotifications.filter(notif => dayBucket(notif.createdAt) === label)}))
    .filter(group => group.items.length > 0);

  const markAll = !showHistory && unreadCount > 0 && <Button
    size="sm"
    variant="outline"
    isLoading={markingAll}
    onClick={async () => {
      setMarkingAll(true);
      try { await markAllNotificationsRead(); } finally { setMarkingAll(false); }
    }}
    leftIcon={<CheckCheck size={15} aria-hidden="true" />}
  >
    Mark all read
  </Button>;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1>Notifications</h1>
            {unreadCount > 0 && (
              <span className="tag only-wide" data-tone="warn">
                {unreadCount} unread
              </span>
            )}
          </div>
        </div>

        {!phone && markAll}
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="segmented" role="group" aria-label="Notifications view">
          <button type="button" aria-pressed={!showHistory} onClick={() => setShowHistory(false)}>Inbox</button>
          <button type="button" aria-pressed={showHistory} onClick={() => setShowHistory(true)}>History</button>
        </div>

        {phone && markAll}

        <div className="filters only-wide" role="group" aria-label="Filter notifications by type">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeFilter === id}
              onClick={() => setActiveFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {showHistory && changes.length > 0 && (
        <section className="section" aria-labelledby="schedule-changes-heading">
          <div className="section-head">
            <h2 id="schedule-changes-heading">Schedule changes</h2>
            <span className="faint num">
              {changes.length} change{changes.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="card">
            <ol className="changes">
              {changes.map((c, i) => (
                <li key={`${c.eventId}-${c.fieldName}-${c.detectedAt ?? i}`} className="change">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong className="font-semibold">{events.find((e) => e.id === c.eventId)?.title || 'Academic Record Update'}</strong>
                    <time className="faint">{formatIstDateTime(c.detectedAt)}</time>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2 small">
                    <span className="tag">{c.fieldName}</span>
                    <del className="change-old">{c.oldValue || 'none'}</del>
                    <span className="sr-only">changed to</span>
                    <ins className="change-new no-underline">{c.newValue || 'none'}</ins>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      {filteredNotifications.length === 0 ? (
        <div className="empty">
          <h3>
            {activeFilter !== 'all'
              ? 'No notifications match this filter'
              : showHistory
              ? 'No read notifications yet'
              : 'You’re all caught up'}
          </h3>
          {activeFilter === 'all' && (
            <p>
              {showHistory
                ? 'Read ones appear here.'
                : 'New ones appear here.'}
            </p>
          )}
        </div>
      ) : (
        <div className="stack">
          {grouped.map(({label, items}) => (
            <section key={label} className="u-group" aria-labelledby={`updates-${label.toLowerCase()}`}>
              <h2 id={`updates-${label.toLowerCase()}`} className="u-group-head">{label}</h2>
              <ul className="p-list">
                {items.map((notif) => {
                  const isUnread = !notif.isRead;
                  const isReschedule = notif.notificationType === 'schedule_changed';
                  const isCancelled = notif.notificationType === 'event_cancelled';
                  const isSeating = notif.notificationType === 'seating_allotted';
                  const linkedEvent = [...events, ...materials].find(event => event.id === notif.eventId);
                  const isUpload = linkedEvent?.kind === 'material';
                  const portalLink = isUpload ? undefined : linkedEvent?.origin === 'lms' || linkedEvent?.origin === 'vitol'
                    ? linkedEvent.submissionUrl : undefined;
                  const portalHref = safeHref(portalLink);
                  const isPlanner = notif.notificationType === 'planner_due' || notif.notificationType === 'planner_rescheduled';
                  const relatedChanges = isReschedule ? changes.filter(change => change.eventId === notif.eventId) : [];

                  const tagTone = isCancelled ? 'bad' : isReschedule ? 'warn' : isSeating || isUpload ? 'info' : undefined;
                  const tagLabel = isCancelled
                    ? 'Cancelled'
                    : isReschedule
                    ? (linkedEvent?.origin === 'vtop' ? 'Exam rescheduled' : 'Schedule updated')
                    : isSeating
                    ? 'Seating allotted'
                    : undefined;

                  const dest = linkedEvent?.origin === 'vtop'
                    ? {to: 'exam-detail' as const, params: {eventId: linkedEvent.id}}
                    : isUpload
                    ? {to: 'course-detail' as const, params: {courseCode: linkedEvent!.courseCode}}
                    : linkedEvent?.origin === 'lms'
                    ? {to: 'assignments' as const}
                    : linkedEvent?.origin === 'vitol'
                    ? {to: 'quizzes' as const}
                    : {to: 'calendar' as const};

                  const Icon = isPlanner ? CalendarDays : isUpload ? FileText : linkedEvent?.origin === 'vtop' ? ClipboardList : linkedEvent?.origin === 'lms' ? ClipboardCheck : linkedEvent?.origin === 'vitol' ? ListChecks : Bell;
                  const read = () => { if (isUnread) void markNotificationRead(notif.id); };
                  const portalLabel = linkedEvent?.origin === 'lms' ? 'Open assignment' : 'Open quiz';

                  const titleNode = portalHref ? (
                    <a className="p-cover" href={portalHref} target="_blank" rel="noopener noreferrer" onClick={read}>{notif.title}</a>
                  ) : linkedEvent || isPlanner ? (
                    <Go className="p-cover" to={dest.to} params={'params' in dest ? dest.params : undefined} onClick={read}>{notif.title}</Go>
                  ) : phone && isUnread ? (
                    <button type="button" className="p-cover" onClick={read}>{notif.title}</button>
                  ) : notif.title;

                  return (
                    <li key={notif.id} className="p-item p-note p-row" data-read={!isUnread || undefined}>
                      <span className="p-icon" data-line={linkedEvent?.origin}><Icon size={20} aria-hidden="true"/></span>
                      <span className="p-main">
                        <span className="u-note-head">
                          <strong>{titleNode}</strong>
                          {tagLabel && <span className="tag" data-tone={tagTone}>{tagLabel}</span>}
                        </span>
                        {notif.body && <span>{notif.body}</span>}
                        {relatedChanges.length > 0 && (
                          <div className="u-note-diff">
                            <DiffViewer
                              changes={relatedChanges.map((c) => ({
                                fieldName: c.fieldName,
                                previousValue: c.oldValue || '',
                                newValue: c.newValue || '',
                              }))}
                            />
                          </div>
                        )}
                      </span>
                      <span className="p-end u-note-end">
                        <span className="u-note-meta">
                          <time dateTime={notif.createdAt}>{formatRelativeAge(Date.parse(notif.createdAt))}</time>
                          {isUnread && <span className="unread" role="img" aria-label="Unread"/>}
                        </span>
                        {!phone && (isUnread || portalHref) && (
                          <span className="u-note-actions">
                            {portalHref && (
                              <a
                                href={portalHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="icon-btn"
                                aria-label={portalLabel}
                                title={portalLabel}
                                onClick={read}
                              >
                                <ExternalLink size={16} aria-hidden="true"/>
                              </a>
                            )}
                            {isUnread && (
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label="Mark read"
                                title="Mark read"
                                onClick={() => void markNotificationRead(notif.id)}
                              >
                                <Check size={16} aria-hidden="true"/>
                              </button>
                            )}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
