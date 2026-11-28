import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

// Report locations only: never echo a discovered credential into CI logs.
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:sk_live_|sk_test_)[A-Za-z0-9]{24,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bAKIA[A-Z0-9]{16}\b/,
  /(?:postgres(?:ql)?|mysql):\/\/[^:\s]+:([^@\s]+)@/,
];
const placeholders = /(?:example|placeholder|replace|your[_-]|<|localhost|127\.0\.0\.1|postgres:postgres@)/i;
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const findings: string[] = [];
for (const file of files) {
  if (!existsSync(file) || /(?:package-lock\.json|SOURCE_RECOVERY\.json|check-secrets\.ts)$/.test(file)) continue;
  const data = readFileSync(file);
  if (data.includes(0)) continue;
  data.toString('utf8').split('\n').forEach((line, index) => {
    if (!placeholders.test(line) && patterns.some(pattern => pattern.test(line))) findings.push(`${file}:${index + 1}`);
  });
}
if (findings.length) { console.error(`Possible credentials found at:\n${findings.join('\n')}`); process.exitCode = 1; }
else console.log('Tracked and pending source credential checks passed.');
