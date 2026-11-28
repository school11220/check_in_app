import { execFileSync } from 'node:child_process';

// Deploy only an exact committed tree. Review/tests happen before promotion.
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
if (dirty) throw Error('Commit the reviewed source before deploying production.');
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
execFileSync('vercel', ['deploy', '--prod', '--skip-domain', '--yes', '--build-env', `RELEASE_SHA=${sha}`, '--build-env', 'RUN_DB_MIGRATIONS=1', '--build-env', 'REQUIRE_PAYMENT_WEBHOOK_SECRET=1', '-m', `gitCommitSha=${sha}`], { stdio: 'inherit' });
