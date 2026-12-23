import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const isFirefox = process.argv.includes('firefox');
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = resolve(rootDir, isFirefox ? 'build-firefox' : 'build');
const distDir = resolve(rootDir, 'dist');

// Build fresh extension bundle
execSync(isFirefox ? 'pnpm run build:firefox' : 'pnpm run build', { cwd: rootDir, stdio: 'inherit' });

const manifest = JSON.parse(readFileSync(resolve(buildDir, 'manifest.json'), 'utf8'));
const zipName = isFirefox ? `intabox-${manifest.version}-firefox.zip` : `intabox-${manifest.version}.zip`;
const zipPath = resolve(distDir, zipName);

mkdirSync(distDir, { recursive: true });
if (existsSync(zipPath)) {
  rmSync(zipPath);
}

// Zip the contents of build dir so manifest.json sits at the archive root
if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path "${buildDir}\\*" -DestinationPath "${zipPath}" -Force`,
    ],
    { stdio: 'inherit' },
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: buildDir, stdio: 'inherit' });
}

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
const storeName = isFirefox ? 'Firefox Add-ons (AMO)' : 'Chrome Web Store';
console.log(`\nReady for ${storeName}: dist/${zipName} (${sizeKb} KB)`);
