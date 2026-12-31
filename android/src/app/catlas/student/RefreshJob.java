package app.catlas.student;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.util.ArrayList;
import java.util.List;

/** About every hour, read the portals that are still signed in. It never opens a sign-in page. */
public final class RefreshJob extends JobService {
  private static final long HOUR = 60 * 60000L;

  static void schedule(Context context) {
    JobScheduler jobs = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    for (JobInfo job : jobs.getAllPendingJobs()) if (job.getId() == 1) return;
    jobs.schedule(new JobInfo.Builder(1, new ComponentName(context, RefreshJob.class)).setPeriodic(HOUR)
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build());
  }
  @Override public boolean onStartJob(final JobParameters job) {
    Store store = new Store(this);
    List<String> stale = new ArrayList<String>();
    for (String source : Portal.ALL) {
      long synced = store.syncedAt(source);
      if (synced > 0 && !store.state(source).equals("signed_out") && System.currentTimeMillis() - synced > HOUR * 3 / 4) stale.add(source);
    }
    if (store.token() == null || stale.isEmpty()) { Reminders.refresh(this); return false; }
    Sync.get(this).start(stale, false, new Runnable() { @Override public void run() { jobFinished(job, false); } });
    return true;
  }
  @Override public boolean onStopJob(JobParameters job) { return false; }
}
