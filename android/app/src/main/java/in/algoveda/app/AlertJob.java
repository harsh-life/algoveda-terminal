package in.algoveda.app;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** The check Android runs about every fifteen minutes. */
public class AlertJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters job) {
        new Thread(() -> {
            Alerts.check(getApplicationContext());
            jobFinished(job, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        return false;
    }
}
