import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Android', 'sdk');
const adb = join(sdk, 'platform-tools', 'adb.exe');
const apk = resolve('../../APK/GymApp-Live.apk');
const url = 'http://127.0.0.1:8100';

async function available() {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes('<app-root');
  } catch {
    return false;
  }
}

async function main() {
  let server;
  if (!(await available())) {
    server = spawn(process.execPath, [
      'node_modules/@angular/cli/bin/ng.js', 'serve', '--host', '127.0.0.1',
      '--port', '8100', '--proxy-config', 'scripts/live-proxy.json', '--live-reload',
    ], { stdio: 'inherit' });
    for (let i = 0; !(await available()); i++) {
      if (server.exitCode !== null || i > 150) {
        server.kill();
        throw new Error('Angular no responde en el puerto 8100.');
      }
      await wait(1000);
    }
  }
  console.log('Gym App Live en ' + url);
  if (process.argv.includes('--server')) return;
  try {
    if (!existsSync(apk)) throw new Error('Falta APK/GymApp-Live.apk. Consulta GitHub/README.md.');
    const run = (...args) => execFileSync(adb, args, { encoding: 'utf8' }).trim();
    const devices = run('devices').split(/\r?\n/).slice(1).filter(Boolean);
    if (devices.length !== 1 || !/\sdevice$/.test(devices[0])) {
      throw new Error('Conecta un solo teléfono Android por USB, activa la depuración y acepta la autorización.');
    }
    run('reverse', 'tcp:8100', 'tcp:8100');
    const pkg = 'com.gymapp.registro.live';
    if (!run('shell', 'pm', 'list', 'packages', pkg).includes('package:' + pkg) || process.argv.includes('--install')) {
      console.log(run('install', '-r', apk));
    }
    console.log(run('shell', 'am', 'start', '-S', '-n', pkg + '/com.gymapp.registro.MainActivity'));
    if (server) console.log('Deja abierta esta ventana. Pulsa Ctrl+C para detener el servidor.');
  } catch (error) {
    if (server) server.kill();
    throw error;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
