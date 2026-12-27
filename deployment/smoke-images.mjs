// Builds must precede this isolated smoke: sinal:51-{app,worker,migrate}.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const rootManifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const migrateManifest = JSON.parse(readFileSync(new URL('./migrate/package.json', import.meta.url)));
if (rootManifest.dependencies.prisma !== migrateManifest.dependencies.prisma) {
  throw new Error('Root and migration Prisma versions must match');
}

const prefix = `saz-images-${process.pid}`;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const database = `postgresql://postgres:smoke@${prefix}-pg:5432/smoke`;
const env = ['-e', `DATABASE_URL=${database}`, '-e', `REDIS_URL=redis://${prefix}-redis:6379`];
const run = (role, ...args) => docker('run', '--rm', '--network', prefix, ...env, `sinal:51-${role}`, ...args);
const sql = statement => docker('exec', `${prefix}-pg`, 'psql', '-U', 'postgres', '-d', 'smoke', '-Atc', statement);

try {
  docker('network', 'create', prefix);
  docker('run', '-d', '--name', `${prefix}-pg`, '--network', prefix, '-e', 'POSTGRES_PASSWORD=smoke', '-e', 'POSTGRES_DB=smoke', 'postgres:16-alpine');
  docker('run', '-d', '--name', `${prefix}-redis`, '--network', prefix, 'redis:7-alpine');
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try { sql('SELECT 1'); ready = true; break; } catch { await pause(500); }
  }
  if (!ready) throw new Error('Postgres startup timed out');
  console.log(run('migrate'));
  console.log(run('worker', 'node', 'dist/seed.cjs'));
  if (sql('SELECT count(*) FROM campaigns') !== '0') throw new Error('Production seed created demo Envios');
  if (Number(sql('SELECT count(*) FROM templates')) < 1) throw new Error('Templates missing');
  sql(`INSERT INTO campaigns (id,name,template_id,created_by,updated_at) SELECT 'smoke-audit','Smoke',id,'smoke',now() FROM templates LIMIT 1;
    INSERT INTO campaign_events (id,campaign_id,run_id,type,level,message,data,created_at) VALUES
      ('old','smoke-audit','smoke','smoke','info','smoke','{}',now()-interval '365 days'),
      ('fresh','smoke-audit','smoke','smoke','info','smoke','{}',now());
    INSERT INTO pending_message_statuses (id,provider_message_id,status,occurred_at,received_at) VALUES
      ('old','smoke-old','DELIVERED',now(),now()-interval '365 days'),
      ('fresh','smoke-fresh','DELIVERED',now(),now());`);
  console.log(run('worker', 'node', 'dist/prune-campaign-events.cjs'));
  for (const table of ['campaign_events', 'pending_message_statuses']) {
    if (sql(`SELECT string_agg(id, ',') FROM ${table}`) !== 'fresh') throw new Error(`${table}: expired/fresh retention failed`);
  }
  sql("DELETE FROM campaigns WHERE id='smoke-audit'; DELETE FROM pending_message_statuses;");
  docker('run', '-d', '--name', `${prefix}-worker`, '--network', prefix, ...env, '-e', 'QUEUE_DASHBOARD_PASSWORD=smoke', '-e', 'EVOLUTION_API_URL=http://unreachable', '-e', 'EVOLUTION_API_KEY=smoke', 'sinal:51-worker');
  docker('run', '-d', '--name', `${prefix}-app`, '--network', prefix, ...env, '-e', 'AUTH_URL=http://localhost:3000', '-e', 'AUTH_SECRET=smoke-test-secret-smoke-test-secret', '-e', 'OPERATOR_USERNAME=smoke', '-e', 'OPERATOR_PASSWORD=smoke', 'sinal:51-app');
  await pause(4000);
  const browser = `
    const jar = new Map();
    async function request(path, options={}) {
      const response = await fetch('http://localhost:3000'+path, {...options, redirect:'manual', headers:{...options.headers, cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')}});
      for(const cookie of response.headers.getSetCookie()) {const pair=cookie.split(';')[0]; const i=pair.indexOf('='); jar.set(pair.slice(0,i),pair.slice(i+1));}
      return response;
    }
    const health=await (await request('/api/health')).json();
    if(health.database!=='up') throw new Error('Database unhealthy');
    const {csrfToken}=await (await request('/api/auth/csrf')).json();
    await request('/api/auth/callback/credentials',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrfToken,username:'smoke',password:'smoke'})});
    for(const path of ['/', '/campaigns','/templates','/sender-number','/nao-enviar-para','/api/templates','/api/dashboard/stats','/api/campaigns']) {
      const response=await request(path);
      if(response.status!==200) throw new Error(path+': '+response.status+' '+response.headers.get('location'));
      console.log(path+' 200');
    }
  `;
  console.log(docker('exec', `${prefix}-app`, 'node', '--input-type=module', '-e', browser));
  const dashboard = String.raw`const headers={authorization:'Basic '+Buffer.from('admin:smoke').toString('base64')};const base='http://127.0.0.1:3001';const html=await fetch(base+'/queues',{headers});if(!html.ok)throw new Error('Dashboard HTML');const text=await html.text();const assets=[...text.matchAll(/(?:src|href)="([^"#]+\.(?:js|css)(?:\?[^\"]*)?)"/g)].map(x=>x[1]);if(!assets.length)throw new Error('No assets');for(const asset of assets){const r=await fetch(new URL(asset,base+'/queues/'),{headers});if(!r.ok)throw new Error(asset+': '+r.status)}const r=await fetch(base+'/queues/api/queues',{headers});if(!r.ok||!(await r.text()).includes('campaign-runs'))throw new Error('Dashboard queues');console.log('Dashboard HTML, assets and queues passed');`;
  console.log(docker('exec', `${prefix}-worker`, 'node', '--input-type=module', '-e', dashboard));
  docker('stop', '-t', '10', `${prefix}-worker`);
  if (docker('inspect', '-f', '{{.State.ExitCode}}', `${prefix}-worker`) !== '0') throw new Error('Worker did not shut down cleanly');
  for (const role of ['app', 'worker']) if (/cannot find module|module_not_found/i.test(docker('logs', `${prefix}-${role}`))) throw new Error(`${role}: missing module`);
  console.log('Production image smoke passed');
} finally {
  for (const role of ['app', 'worker', 'redis', 'pg']) { try { docker('rm', '-f', `${prefix}-${role}`); } catch {} }
  try { docker('network', 'rm', prefix); } catch {}
}

