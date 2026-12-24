// Each app under apps/ keeps the package.json and lockfile its agent wrote; install each one as it is.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const apps = join(import.meta.dirname, '..', 'apps');
for (const app of readdirSync(apps)) {
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], {
    cwd: join(apps, app),
    stdio: 'inherit',
  });
}
