import { spawnSync } from 'node:child_process';
import path from 'node:path';
const cli = path.resolve('node_modules/electron-builder/out/cli/cli.js');
const result = spawnSync(process.execPath, [cli, '--win', 'portable', '--x64', '--publish', 'never'], { stdio: 'inherit', env: { ...process.env, ELECTRON_BUILDER_COMPRESSION_LEVEL: '5' } });
process.exit(result.status ?? 1);
