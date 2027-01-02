import React, { useState } from 'react';
import { Bell, CalendarDays, CheckCheck, ClipboardCheck, ClipboardList, FileText, ListChecks } from 'lucide-react';
import { usePhone } from '../components/Phone.js';
import { useApp } from '../context/AppContext.js';
import { Button } from '../components/Button.js';
import { Go } from '../components/Go.js';
import { DiffViewer } from '../components/DiffViewer.js';
import { formatIstDateTime, formatRelativeAge, safeHref } from '../format.js';

type NotificationFilter = 'all' | 'uploads' | 'rescheduled' | 'seating' | 'deadline' | 'system';

const FILTERS: ReadonlyArray<[NotificationFilter, string]> = [
  ['all', 'All types'],
  ['uploads', 'Uploads'],
  ['rescheduled', 'Rescheduled'],
  ['seating', 'Seating'],
  ['deadline', 'Deadlines'],
  ['system', 'System'],
];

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
    <div className="page" style={{maxWidth: 820, marginInline: 0}}>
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
        <ul className={phone ? 'p-list' : 'rows'}>
          {filteredNotifications.map((notif) => {
            const isUnread = !notif.isRead;
            const isReschedule = notif.notificationType === 'schedule_changed';
            const isCancelled = notif.notificationType === 'event_cancelled';
            const isSeating = notif.notificationType === 'seating_allotted';
            const linkedEvent = [...events, ...materials].find(event => event.id === notif.eventId);
            const isUpload = linkedEvent?.kind === 'material';
            const portalLink = isUpload ? undefined : linkedEvent?.origin === 'lms' || linkedEvent?.origin === 'vitol'
              ? linkedEvent.submissionUrl : undefined;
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
              ? {to: 'exam-detail' as const, params: {eventId: linkedEvent.id}, label: 'Exam details'}
              : isUpload
              ? {to: 'course-detail' as const, params: {courseCode: linkedEvent!.courseCode}, label: 'Open course material'}
              : linkedEvent?.origin === 'lms'
              ? {to: 'assignments' as const, label: 'Assignments'}
              : linkedEvent?.origin === 'vitol'
              ? {to: 'quizzes' as const, label: 'Quizzes'}
              : {to: 'calendar' as const, label: 'Open Calendar'};

            if (phone) {
              const Icon = isPlanner ? CalendarDays : isUpload ? FileText : linkedEvent?.origin === 'vtop' ? ClipboardList : linkedEvent?.origin === 'lms' ? ClipboardCheck : linkedEvent?.origin === 'vitol' ? ListChecks : Bell;
              const read = () => { if (isUnread) void markNotificationRead(notif.id); };
              const props = { className: 'p-item p-note', 'data-read': !isUnread || undefined, onClick: read };
              const content = <>
                <span className="p-icon" data-line={linkedEvent?.origin}><Icon size={20} aria-hidden="true"/></span>
                <span className="p-main"><strong>{notif.title}</strong><span>{notif.body}</span></span>
                <span className="p-end"><span>{formatRelativeAge(Date.parse(notif.createdAt))}</span>{isUnread && <span className="unread" role="img" aria-label="Unread"/>}</span>
              </>;
              return <li key={notif.id}>{safeHref(portalLink) ? <a href={safeHref(portalLink)} target="_blank" rel="noopener noreferrer" {...props}>{content}</a>
                : linkedEvent || isPlanner ? <Go to={dest.to} params={'params' in dest ? dest.params : undefined} {...props}>{content}</Go>
                : <button type="button" {...props}>{content}</button>}</li>;
            }
            return (
              <li key={notif.id} className="row" style={{gridTemplateColumns: 'minmax(0, 1fr)'}}>
                <article className="grid gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {isUnread && <span className="unread" role="img" aria-label="Unread"/>}
                      <h3 className="row-title">{notif.title}</h3>
                      {tagLabel && <span className="tag" data-tone={tagTone}>{tagLabel}</span>}
                    </div>
                    <time className="faint" dateTime={notif.createdAt}>
                      {formatRelativeAge(Date.parse(notif.createdAt))}
                    </time>
                  </div>

                  <p className="muted prose">{notif.body}</p>

                  {relatedChanges.length > 0 && (
                    <div className="mt-1">
                      <DiffViewer
                        changes={relatedChanges.map((c) => ({
                          fieldName: c.fieldName,
                          previousValue: c.oldValue || '',
                          newValue: c.newValue || '',
                        }))}
                      />
                    </div>
                  )}

                  <div className="flex flex-row-reverse justify-end gap-5">
                    {isUnread && (
                      <button type="button" className="link small" onClick={() => void markNotificationRead(notif.id)}>
                        Mark read
                      </button>
                    )}
                    {safeHref(portalLink) ? (
                      <a
                        href={safeHref(portalLink)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="link small"
                        onClick={() => { if (isUnread) void markNotificationRead(notif.id); }}
                      >
                        {linkedEvent?.origin === 'lms' ? 'Open assignment' : 'Open quiz'}
                      </a>
                    ) : (linkedEvent || isPlanner) && (
                      <Go
                        className="link small"
                        to={dest.to}
                        params={'params' in dest ? dest.params : undefined}
                        onClick={() => { if (isUnread) void markNotificationRead(notif.id); }}
                      >
                        {dest.label}
                      </Go>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
