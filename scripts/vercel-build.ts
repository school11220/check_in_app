import { execFileSync } from 'node:child_process';

function run(command: string, args: string[]) {
  execFileSync(command, args, { stdio: 'inherit', env: process.env });
}

if ((process.env.VERCEL_ENV === 'production' || process.env.REQUIRE_PAYMENT_WEBHOOK_SECRET === '1') && !process.env.RAZORPAY_WEBHOOK_SECRET) {
  throw new Error('Set RAZORPAY_WEBHOOK_SECRET to the signing secret configured in Razorpay before production rollout.');
}

if (process.env.RUN_DB_MIGRATIONS === '1' || process.env.VERCEL_ENV === 'production') {
  run('npm', ['run', 'db:production:apply']);
}

run('next', ['build', '--webpack']);
