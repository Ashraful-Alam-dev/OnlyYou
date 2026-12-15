/**
 * One console line per scheduler / background-job step, so cron ticks and queue jobs are easy to
 * follow in the worker output. Silent under Jest (NODE_ENV=test) to keep test output readable.
 */
export function jobLog(job: string, msg: string, tag = 'scheduler'): void {
  if (process.env.NODE_ENV === 'test') return;
  console.log(`[${tag}] ${new Date().toISOString()} ${job.padEnd(22)} ${msg}`);
}
