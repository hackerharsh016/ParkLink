// Cross-platform Capacitor Android debug APK builder.
// Prefers Android Studio JBR (JDK 21) when available on Windows.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const androidDir = path.resolve(process.cwd(), 'android');
if (!fs.existsSync(androidDir)) {
  console.error('[android:build] android/ directory not found. Run `npx cap add android` first.');
  process.exit(1);
}

const env = { ...process.env };
const jbrWin = 'C:\\Program Files\\Android\\Android Studio\\jbr';
if (process.platform === 'win32' && fs.existsSync(jbrWin)) {
  env.JAVA_HOME = jbrWin;
  env.PATH = `${path.join(jbrWin, 'bin')};${env.PATH ?? ''}`;
}

const cmd = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
const res = spawnSync(cmd, ['assembleDebug'], {
  cwd: androidDir,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(res.status ?? 1);
