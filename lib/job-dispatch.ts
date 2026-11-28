import { after } from 'next/server';
import { processBackgroundJobs } from '@/lib/job-worker';

// The transaction is already committed before dispatch. A function timeout or
// provider outage leaves the persisted job available to the cron worker.
export function dispatchJobs() {
  after(async () => {
    try { await processBackgroundJobs(10); }
    catch (error) { console.error('Background dispatch deferred to the scheduled worker', error); }
  });
}
