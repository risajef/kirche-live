import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const binarySuffix = { linux: '', win32: '.exe' }[process.platform];

if (Number(process.versions.node.split('.')[0]) < 26) {
  throw new Error('Der Executable-Build benötigt Node.js 26 oder neuer.');
}
if (binarySuffix === undefined || process.arch !== 'x64') {
  throw new Error('Der Build unterstützt Windows und Linux auf x64.');
}

const nodeFolder = dirname(process.execPath);
const nodeLicense = [
  process.env.NODE_LICENSE_FILE,
  join(nodeFolder, 'LICENSE'),
  join(nodeFolder, '..', 'LICENSE'),
].find(path => path && existsSync(path));

if (!nodeLicense) {
  throw new Error('Node.js-Lizenz fehlt. Setze NODE_LICENSE_FILE auf die LICENSE-Datei deiner Node.js-Distribution.');
}

const temp = await mkdtemp(join(tmpdir(), 'kirche-live-build-'));
try {
  const entry = join(temp, 'app.cjs');
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['server.js'],
    outfile: entry,
    bundle: true,
    platform: 'node',
    target: 'node26',
    format: 'cjs',
    define: { 'import.meta.url': 'undefined' },
    metafile: true,
  });
  const packages = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const entry = input.replaceAll('\\', '/').match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/);
    if (entry) packages.add(entry[1]);
  }
  const notices = [
    'Node.js und mitgelieferte Komponenten', await readFile(nodeLicense, 'utf8'),
    'Mediabunny 1.66.5 (MPL-2.0) · Source https://www.npmjs.com/package/mediabunny/v/1.66.5',
    await readFile(join(root, 'node_modules', 'mediabunny', 'LICENSE'), 'utf8'),
    'LAME JavaScript encoder (@breezystack/lamejs 1.2.7, LGPL-3.0) · Source https://github.com/shijinyu/lamejs/tree/1fb0ef5fa177413107e2e107d054a9b994e3f79c · https://lame.sourceforge.net/',
    'Rebuild with a replacement encoder: https://github.com/risajef/kirche-live#mp3-encoder-quellcode-und-neuaufbau',
    await readFile(join(root, 'licenses', 'LGPL-3.0.txt'), 'utf8'),
    await readFile(join(root, 'licenses', 'GPL-3.0.txt'), 'utf8'),
    'DM Sans', await readFile(join(root, 'public', 'dm-sans-OFL.txt'), 'utf8'),
  ];
  for (const name of [...packages].sort()) {
    const directory = join(root, 'node_modules', name);
    const license = (await readdir(directory)).find(file => /^(licen[cs]e|copying)(\.[\w-]+)?$/i.test(file));
    if (!license) throw new Error(`Lizenzdatei fehlt für ${name}.`);
    notices.push(name, await readFile(join(directory, license), 'utf8'));
  }

  const publicDir = join(root, 'public');
  const assets = Object.fromEntries(
    (await readdir(publicDir, { withFileTypes: true }))
      .filter(file => file.isFile())
      .map(file => [file.name, join(publicDir, file.name)]),
  );
  assets['mediabunny.mjs'] = join(root, 'node_modules', 'mediabunny', 'dist', 'bundles', 'mediabunny.min.mjs');
  const packageInfo = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const version = process.env.KIRCHE_BUILD_VERSION || packageInfo.version;
  if (!/^\d{1,4}\.\d{1,3}\.\d{1,3}$/.test(version)) throw new Error('Ungültige Build-Version.');
  assets['release-version'] = join(temp, 'release-version');
  assets['update-public.pem'] = join(root, 'desktop-update-public.pem');
  await writeFile(assets['release-version'], version);
  const name = `kirche-live${binarySuffix}`;
  const executable = join(temp, name);
  const config = join(temp, 'sea.json');
  await writeFile(config, JSON.stringify({
    main: entry,
    output: executable,
    assets,
    disableExperimentalSEAWarning: true,
    execArgvExtension: 'none',
  }));
  execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });

  await mkdir(dist, { recursive: true });
  await copyFile(executable, join(dist, name));
  await copyFile(join(root, 'DESKTOP-START.txt'), join(dist, 'START.txt'));
  await copyFile(join(root, '.env.example'), join(dist, 'config.env.example'));
  await writeFile(join(dist, 'THIRD-PARTY-LICENSES.txt'), notices.join('\n\n'));
  console.log(resolve(dist, name));
} finally {
  await rm(temp, { recursive: true, force: true });
}
