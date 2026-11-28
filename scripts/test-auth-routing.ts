import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { NextRequest, NextResponse } from 'next/server';
import { resolveRole } from '../lib/clerk-role-utils';

async function main() {
  let userId: string | null = 'admin-user';
  let role: string | undefined = 'ADMIN';
  let orgRole: string | null = null;
  let lookups = 0;
  const compiled = ts.transpileModule(readFileSync(new URL('../proxy.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const proxyModule = { exports: {} as any };
  runInNewContext(compiled.outputText, {
    exports: proxyModule.exports,
    module: proxyModule,
    console,
    URL,
    require: (name: string) => {
      if (name === 'next/server') return { NextResponse };
      if (name === '@/lib/app-user') return { getAppUser: async () => { lookups += 1; return { role: resolveRole(orgRole, role) }; } };
      if (name === '@clerk/nextjs/server') return {
        clerkMiddleware: (handler: unknown) => handler,
        createRouteMatcher: (routes: string[]) => (request: NextRequest) => routes.some(route =>
          route.endsWith('(.*)')
            ? request.nextUrl.pathname.startsWith(route.slice(0, -4))
            : request.nextUrl.pathname === route),
        clerkClient: async () => ({ users: { getUser: async () => {
          lookups += 1;
          return { publicMetadata: { role } };
        } } }),
      };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const request = (path: string) => proxyModule.exports.default(
    async () => ({ userId, orgRole }),
    new NextRequest(`https://eventhub.example${path}`),
  ) as Promise<Response>;
  const location = async (path: string) => (await request(path)).headers.get('location');

  assert.equal(await location('/unauthorized'), 'https://eventhub.example/admin', 'authorized users must recover by refreshing the restricted page');
  assert.equal(await location('/admin'), null);
  role = undefined;
  assert.equal(await location('/unauthorized'), null, 'missing roles must remain restricted without a redirect loop');
  assert.equal(await location('/admin'), 'https://eventhub.example/unauthorized');
  role = 'ORGANIZER';
  assert.equal(await location('/unauthorized'), 'https://eventhub.example/organizer');
  role = 'SCANNER';
  assert.equal(await location('/unauthorized'), 'https://eventhub.example/checkin');
  role = 'ADMIN';
  orgRole = 'org:member';
  assert.equal(await location('/admin'), null, 'organization membership cannot override application access');
  role = 'SCANNER';
  orgRole = 'org:admin';
  assert.equal(await location('/admin'), 'https://eventhub.example/checkin', 'organization admin cannot elevate application permissions');
  userId = null;
  assert.equal(await location('/admin'), 'https://eventhub.example/login');
  assert.equal(await location('/unauthorized'), null);
  const beforeApi = lookups;
  assert.equal(await location('/api/auth/me'), null);
  assert.equal(lookups, beforeApi, 'API routes retain their own authorization');
  console.log('Admin recovery and role boundary routing tests passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
