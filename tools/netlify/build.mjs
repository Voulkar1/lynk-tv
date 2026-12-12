// LYNK TV: builds the Netlify site into dist/netlify (PWA + /api function).
// Run after `pnpm nx build web --configuration=pwa`.
import { build } from 'esbuild';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';

// --api-only: just the /api function (the always-on server for the TV app),
// written to dist/netlify-api. Otherwise the web app plus the function.
const apiOnly = process.argv.includes('--api-only');
const out = apiOnly ? 'dist/netlify-api' : 'dist/netlify';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/functions`, { recursive: true });
if (apiOnly) {
    mkdirSync(`${out}/public`, { recursive: true });
    writeFileSync(
        `${out}/public/index.html`,
        '<!doctype html><meta charset="utf-8"><title>LYNK TV server</title><p>LYNK TV server · lynkts.com</p>\n'
    );
    // Fire TV / Android TV download (Downloader app: <site>/tv).
    if (existsSync('dist/android/lynk-tv.apk'))
        cpSync('dist/android/lynk-tv.apk', `${out}/public/lynk-tv.apk`);
} else {
    cpSync('dist/apps/web', `${out}/public`, { recursive: true });
    writeFileSync(
        `${out}/public/assets/app-config.js`,
        "window.__IPTVNATOR_CONFIG__ = Object.assign({}, window.__IPTVNATOR_CONFIG__, { BACKEND_URL: '/api' });\n"
    );
}

await build({
    entryPoints: ['apps/web-backend/src/netlify.ts'],
    outfile: `${out}/functions/api.mjs`,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
        js: "import { createRequire as __lynkCreateRequire } from 'node:module'; import { fileURLToPath as __lynkF } from 'node:url'; import { dirname as __lynkD } from 'node:path'; const require = __lynkCreateRequire(import.meta.url); const __filename = __lynkF(import.meta.url); const __dirname = __lynkD(__filename);",
    },
    tsconfig: 'apps/web-backend/tsconfig.app.json',
    // Server storage is off on Netlify; keep the native module out of the bundle.
    plugins: [
        {
            // The phone setup page, served by the function itself.
            name: 'lynk-tv-setup',
            setup(b) {
                b.onResolve({ filter: /^virtual:lynk-tv-setup$/ }, () => ({
                    path: 'tv-setup',
                    namespace: 'lynk',
                }));
                b.onLoad({ filter: /.*/, namespace: 'lynk' }, () => {
                    const dir = 'dist/apps/tv-setup';
                    const read = (f) => readFileSync(`${dir}/${f}`, 'utf8');
                    return {
                        contents: `export default ${JSON.stringify({
                            html: read('index.html'),
                            css: read('setup.css'),
                            js: read('setup.js'),
                        })};`,
                        loader: 'js',
                    };
                });
            },
        },
        {
            name: 'stub-native',
            setup(b) {
                b.onResolve({ filter: /^better-sqlite3$/ }, () => ({
                    path: 'better-sqlite3',
                    namespace: 'stub',
                }));
                b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
                    contents:
                        'module.exports = function () { throw new Error("Server storage is not available on this host."); };',
                }));
            },
        },
    ],
    logLevel: 'warning',
});

writeFileSync(
    `${out}/netlify.toml`,
    `[build]
  publish = "public"
  functions = "functions"

[functions]
  node_bundler = "none"

${apiOnly ? `[[redirects]]
  from = "/tv"
  to = "/lynk-tv.apk"
  status = 302

[[headers]]
  for = "/lynk-tv.apk"
  [headers.values]
    Content-Type = "application/vnd.android.package-archive"
    Content-Disposition = "attachment; filename=lynk-tv.apk"
    Cache-Control = "no-cache"
` : `[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
`}
[[headers]]
  for = "/assets/app-config.js"
  [headers.values]
    Cache-Control = "no-store"
`
);
console.log('Netlify site ready in', out);
