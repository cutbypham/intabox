import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = resolve(rootDir, 'build');
const distDir = resolve(rootDir, 'dist');

// Build fresh extension bundle
execSync('pnpm run build', { cwd: rootDir, stdio: 'inherit' });

const manifest = JSON.parse(readFileSync(resolve(buildDir, 'manifest.json'), 'utf8'));
const zipName = `intabox-${manifest.version}.zip`;
const zipPath = resolve(distDir, zipName);

mkdirSync(distDir, { recursive: true });
if (existsSync(zipPath)) {
  rmSync(zipPath);
}

// Zip the contents of build/ so manifest.json sits at the archive root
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
console.log(`\nReady for Chrome Web Store: dist/${zipName} (${sizeKb} KB)`);
