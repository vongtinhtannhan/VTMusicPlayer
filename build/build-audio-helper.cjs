const { execFileSync } = require('node:child_process');
const path = require('node:path');

function buildAudioHelper() {
  if (process.platform !== 'win32') throw new Error('Build the Windows audio helper on Windows.');
  const framework = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const directory = path.join(__dirname, '..', 'electron', 'native');
  execFileSync(path.join(framework, 'csc.exe'), [
    '/nologo', '/target:exe', '/platform:anycpu', '/optimize+',
    '/reference:System.Web.Extensions.dll',
    `/out:${path.join(directory, 'AudioEndpoints.exe')}`,
    path.join(directory, 'AudioEndpoints.cs'),
  ], { stdio: 'inherit', windowsHide: true });
}

module.exports = async function beforePack(context) {
  await require('esbuild').build({
    entryPoints: [path.join(__dirname, '..', 'electron', 'metadata-worker.cjs')],
    outfile: path.join(__dirname, '..', 'dist', 'electron-metadata-worker.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
  });
  if (context.electronPlatformName === 'win32') buildAudioHelper();
};
if (require.main === module) buildAudioHelper();
