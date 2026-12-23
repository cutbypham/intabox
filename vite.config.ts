import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type PluginOption } from 'vite';
import { defineConfig } from 'vitest/config';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname);
const srcDir = resolve(rootDir, 'src');
const publicDir = resolve(rootDir, 'public');
const buildDir = resolve(rootDir, 'build');

function intaboxExtensionPlugin(isDev: boolean, isFirefox: boolean, buildId: string): PluginOption {
  const mode = isDev ? 'development' : 'production';
  const targetOutDir = isFirefox ? resolve(rootDir, 'build-firefox') : buildDir;
  const targetBrowser = isFirefox ? 'firefox128' : 'chrome120';
  const buildDefine = { __INTABOX_BUILD_ID__: JSON.stringify(buildId) };

  return {
    name: 'intabox-extension-plugin',
    async writeBundle() {
      const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8')) as {
        version: string;
        description: string;
      };

      const commonWorkerBuild = {
        target: targetBrowser,
        minify: !isDev,
        sourcemap: isDev,
        modulePreload: false as const,
        emptyOutDir: false,
        reportCompressedSize: !isDev,
      };

      // 1. Self-contained MV3 background script / service worker (ES module, zero DOM/window preload)
      await build({
        configFile: false,
        mode,
        publicDir: false,
        define: buildDefine,
        resolve: { alias: { '@': srcDir } },
        build: {
          ...commonWorkerBuild,
          outDir: targetOutDir,
          lib: {
            entry: resolve(srcDir, 'background', 'index.ts'),
            formats: ['es'],
            fileName: () => 'background.js',
          },
        },
      });

      // 2. Classic IIFE on-demand content script (injected only for link-title lookup)
      await build({
        configFile: false,
        mode,
        publicDir: false,
        resolve: { alias: { '@': srcDir } },
        build: {
          ...commonWorkerBuild,
          outDir: targetOutDir,
          lib: {
            entry: resolve(srcDir, 'contentscript', 'index.ts'),
            name: 'IntaboxContentScript',
            formats: ['iife'],
            fileName: () => 'contentscript.js',
          },
        },
      });

      // 3. MV3 manifest.json (Chrome or Firefox target)
      const baseManifest = {
        manifest_version: 3,
        name: 'Intabox',
        description: pkg.description,
        version: pkg.version,
        commands: {
          _execute_action: {
            suggested_key: {
              default: 'Alt+A',
            },
          },
          'display-intabox': {
            suggested_key: {
              default: 'Alt+Shift+A',
            },
            description: 'Display Intabox',
          },
          'send-current-tab-to-intabox': {
            description: 'Send the current tab to Intabox',
          },
        },
        options_ui: {
          page: 'options.html',
          open_in_tab: true,
        },
        icons: {
          16: 'images/intabox-icon16.png',
          32: 'images/intabox-icon32.png',
          48: 'images/intabox-icon48.png',
          64: 'images/intabox-icon64.png',
          128: 'images/intabox-icon128.png',
        },
        action: {
          default_icon: {
            19: 'images/intabox-icon19.png',
            38: 'images/intabox-icon38.png',
          },
        },
      };

      const manifest = isFirefox
        ? {
            ...baseManifest,
            browser_specific_settings: {
              gecko: {
                id: 'intabox@cutbypham.github.io',
                strict_min_version: '142.0',
                data_collection_permissions: {
                  required: ['none'],
                },
              },
            },
            permissions: ['unlimitedStorage', 'storage', 'activeTab', 'scripting', 'tabs', 'tabGroups', 'contextMenus'],
            background: {
              scripts: ['background.js'],
              type: 'module',
            },
            content_security_policy: {
              extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data: moz-extension: https: http:;",
            },
          }
        : {
            ...baseManifest,
            minimum_chrome_version: '120',
            permissions: [
              'favicon',
              'unlimitedStorage',
              'storage',
              'activeTab',
              'scripting',
              'tabs',
              'tabGroups',
              'contextMenus',
            ],
            background: {
              service_worker: 'background.js',
              type: 'module',
            },
            content_security_policy: {
              extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data: chrome-extension:;",
            },
          };

      mkdirSync(targetOutDir, { recursive: true });
      writeFileSync(resolve(targetOutDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    },
  };
}

export default defineConfig(({ mode }) => {
  const isDev = mode === 'development' || mode === 'firefox-dev';
  const isFirefox = mode === 'firefox' || mode === 'firefox-dev' || process.env.INTABOX_TARGET === 'firefox';
  const targetOutDir = isFirefox ? resolve(rootDir, 'build-firefox') : buildDir;
  const targetBrowser = isFirefox ? 'firefox128' : 'chrome120';
  const buildId = String(Date.now());

  return {
    root: srcDir,
    base: './',
    publicDir,
    define: {
      __INTABOX_BUILD_ID__: JSON.stringify(buildId),
    },
    resolve: {
      alias: {
        '@': srcDir,
      },
    },
    plugins: [intaboxExtensionPlugin(isDev, isFirefox, buildId)],
    build: {
      outDir: targetOutDir,
      emptyOutDir: true,
      target: targetBrowser,
      minify: !isDev,
      cssMinify: !isDev,
      sourcemap: isDev,
      modulePreload: { polyfill: false },
      reportCompressedSize: !isDev,
      rollupOptions: {
        input: {
          intabox: resolve(srcDir, 'intabox.html'),
          options: resolve(srcDir, 'options.html'),
          'import-export': resolve(srcDir, 'import-export.html'),
          placeholder: resolve(srcDir, 'placeholder.html'),
        },
        output: {
          entryFileNames: 'assets/[name].[hash].js',
          chunkFileNames: 'assets/[name].[hash].js',
          assetFileNames: 'assets/[name].[hash].[ext]',
        },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      include: ['**/*.test.ts'],
      setupFiles: [resolve(rootDir, 'test-utils/vitest.setup.ts')],
    },
  };
});
