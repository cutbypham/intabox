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

function intaboxExtensionPlugin(isDev: boolean, buildId: string): PluginOption {
  const mode = isDev ? 'development' : 'production';
  const buildDefine = { __INTABOX_BUILD_ID__: JSON.stringify(buildId) };

  return {
    name: 'intabox-extension-plugin',
    async writeBundle() {
      const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8')) as {
        version: string;
        description: string;
      };

      const commonWorkerBuild = {
        target: 'chrome120',
        minify: !isDev,
        sourcemap: isDev,
        modulePreload: false as const,
        emptyOutDir: false,
        reportCompressedSize: !isDev,
      };

      // 1. Self-contained MV3 Service Worker (ES module, zero DOM/window preload)
      await build({
        configFile: false,
        mode,
        publicDir: false,
        define: buildDefine,
        resolve: { alias: { '@': srcDir } },
        build: {
          ...commonWorkerBuild,
          outDir: buildDir,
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
          outDir: buildDir,
          lib: {
            entry: resolve(srcDir, 'contentscript', 'index.ts'),
            name: 'IntaboxContentScript',
            formats: ['iife'],
            fileName: () => 'contentscript.js',
          },
        },
      });

      // 3. Modern Chrome MV3 manifest.json
      const manifest = {
        manifest_version: 3,
        minimum_chrome_version: '120',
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
        permissions: ['favicon', 'unlimitedStorage', 'storage', 'activeTab', 'scripting', 'tabs', 'tabGroups', 'contextMenus'],
        action: {
          default_icon: {
            19: 'images/intabox-icon19.png',
            38: 'images/intabox-icon38.png',
          },
        },
        background: {
          service_worker: 'background.js',
          type: 'module',
        },
        content_security_policy: {
          extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data: chrome-extension:;",
        },
      };

      mkdirSync(buildDir, { recursive: true });
      writeFileSync(resolve(buildDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    },
  };
}

export default defineConfig(({ mode }) => {
  const isDev = mode === 'development';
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
    plugins: [intaboxExtensionPlugin(isDev, buildId)],
    build: {
      outDir: buildDir,
      emptyOutDir: true,
      target: 'chrome120',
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
