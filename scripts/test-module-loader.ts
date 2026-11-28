import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const nativeRequire = createRequire(import.meta.url);
export function load(file: string, mocks: Record<string, unknown>, cache = new Map<string, any>()): any {
  const path = resolve(file);
  if (cache.has(path)) return cache.get(path);
  const loadedModule = { exports: {} };
  cache.set(path, loadedModule.exports);
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  runInNewContext(code, { module: loadedModule, exports: loadedModule.exports, Buffer, process, atob, AbortSignal, fetch: mocks.fetch || fetch, crypto: globalThis.crypto, URL, Date, console: { ...console, error: () => {} }, require: (name: string) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith('@/') || name.startsWith('.')) {
      const target = name.startsWith('@/') ? resolve(name.slice(2)) : resolve(dirname(path), name);
      return load(existsSync(`${target}.ts`) ? `${target}.ts` : `${target}/index.ts`, mocks, cache);
    }
    return nativeRequire(name);
  } });
  return loadedModule.exports;
}
