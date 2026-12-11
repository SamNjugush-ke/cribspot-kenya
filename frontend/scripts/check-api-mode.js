#!/usr/bin/env node
// W1-17 (H-022): local single-origin mode can never be active in production.
//  1. next.config.js with NEXT_PUBLIC_API_SAME_ORIGIN=true: rewrites only for `next dev`,
//     none for `next build` / `next start`; without the flag, none at all.
//  2. src/lib/apiOrigin.ts requires NODE_ENV === "development" (inlined as "production" by next build).
//  3. If a production build exists (.next/routes-manifest.json), it contains no /api, /uploads
//     or /socket.io rewrites, whatever the local .env says.
const fs = require('fs');
const path = require('path');
const { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } = require('next/constants');

const root = path.join(__dirname, '..');
const configPath = path.join(root, 'next.config.js');
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

function loadConfig(env) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const k of Object.keys(env)) if (env[k] === undefined) delete process.env[k];
  delete require.cache[require.resolve(configPath)];
  const warn = console.warn;
  console.warn = () => {};
  try {
    return require(configPath);
  } finally {
    console.warn = warn;
    process.env = saved;
  }
}

async function rewritesOf(factory, phase) {
  const cfg = factory(phase);
  return typeof cfg.rewrites === 'function' ? await cfg.rewrites() : [];
}

(async () => {
  console.warn = () => {}; // the config's own 'ignored outside next dev' notice is expected here
  const proxied = (list) => list.filter((r) => /^\/(api|uploads|socket\.io|docs)/.test(r.source));

  const on = loadConfig({ NEXT_PUBLIC_API_SAME_ORIGIN: 'true', BACKEND_INTERNAL_URL: 'http://backend.internal:4999' });
  for (const phase of [PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER]) {
    const r = await rewritesOf(on, phase);
    check(proxied(r).length === 0, `flag on, ${phase}: expected no API rewrites, got ${r.length}`);
    check(!on(phase).skipTrailingSlashRedirect, `flag on, ${phase}: trailing-slash behaviour must be unchanged`);
  }
  const dev = await rewritesOf(on, PHASE_DEVELOPMENT_SERVER);
  for (const prefix of ['/api/', '/uploads/', '/socket.io', '/docs']) {
    check(
      dev.some((r) => r.source.startsWith(prefix) && r.destination.startsWith('http://backend.internal:4999')),
      `flag on, next dev: missing rewrite for ${prefix} to BACKEND_INTERNAL_URL`
    );
  }

  const off = loadConfig({ NEXT_PUBLIC_API_SAME_ORIGIN: undefined });
  check(proxied(await rewritesOf(off, PHASE_DEVELOPMENT_SERVER)).length === 0, 'flag off, next dev: expected no API rewrites');

  const src = fs.readFileSync(path.join(root, 'src/lib/apiOrigin.ts'), 'utf8');
  check(
    /NEXT_PUBLIC_API_SAME_ORIGIN === 'true' && process\.env\.NODE_ENV === 'development'/.test(src),
    'src/lib/apiOrigin.ts must require NODE_ENV === "development" for single-origin mode'
  );

  const manifestPath = path.join(root, '.next', 'routes-manifest.json');
  let built = 'no production build found';
  if (fs.existsSync(manifestPath)) {
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const all = Array.isArray(m.rewrites) ? m.rewrites : [...(m.rewrites?.beforeFiles || []), ...(m.rewrites?.afterFiles || []), ...(m.rewrites?.fallback || [])];
    check(proxied(all).length === 0, `.next build contains ${proxied(all).length} API rewrite(s)`);
    built = `.next build has ${proxied(all).length} API rewrites`;
  }

  if (failures.length) {
    console.error(`api-mode:check FAILED\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`api-mode:check OK — single-origin mode only under next dev; ${built}.`);
})();
