#!/bin/sh
# 本次发布专用：不更新依赖，不替换 MySQL，不恢复旧业务数据。
set -eu
umask 077
RELEASE=sg-20261019-readability-r1
STAGE=/opt/soulsguide-release-20261019-readability-r1
ACTIVE=/opt/soulsguide
PREVIOUS=/opt/soulsguide-previous-20261019-readability-r1
LOCK=/opt/soulsguide-readability-20261019-r1.lock
OLD_SERVER=sha256:508b331305a56775d121cdf5f61f39933caf182c090e2d2801bb85985e0424ba
OLD_NGINX=sha256:2e3d734b217a75a902f95fbdd7491b90d693e4e6cfd0a883c811a93a955b8109
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml

for folder in "$ACTIVE" "$STAGE"; do
  [ "$(readlink -f "$folder")" = "$folder" ] || exit 2
done
[ ! -e "$PREVIOUS" ] || exit 2
[ "$(docker inspect sg-server --format '{{.Image}}')" = "$OLD_SERVER" ] || exit 2
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$OLD_NGINX" ] || exit 2
curl --max-time 10 -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q sg-20261018-maintenance-r2
MYSQL_BEFORE=$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')
mkdir "$LOCK"
moved_previous=0
swapped=0
complete=0
cleanup() {
  code=$?
  trap - EXIT HUP INT TERM
  if [ "$moved_previous" = 1 ] && [ "$complete" = 0 ]; then
    docker image tag "$OLD_SERVER" soulsguide-server || code=1
    docker image tag "$OLD_NGINX" soulsguide-nginx || code=1
    if [ "$swapped" = 1 ]; then
      mv "$ACTIVE" "$STAGE" || code=1
    fi
    mv "$PREVIOUS" "$ACTIVE" || code=1
    cd "$ACTIVE"
    docker compose up -d --no-deps --no-build server nginx || code=1
    echo 'APPLICATION_ROLLBACK: original images/source restored; business database was not restored.' >&2
  fi
  rmdir "$LOCK" || code=1
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

cd "$STAGE"
sha256sum -c source-files.sha256 >/dev/null
sha256sum -c dist-files.sha256 >/dev/null
grep -q "$RELEASE" client/dist/release.json
cp "$ACTIVE/.env" .env
chmod 600 .env

# 主机 Node 仅解析配置和指纹；应用构建/测试仍使用原来的 Node 24 容器。
node - "$ACTIVE" "$STAGE" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [active, stage] = process.argv.slice(2);
function run(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
  if (result.status !== 0) throw Error('Deployment preflight command failed; private output suppressed');
  return result.stdout;
}
function config(folder) {
  return JSON.parse(run(['compose', '--project-name', 'soulsguide', '--project-directory', active,
    '--env-file', path.join(active, '.env'), '-f', path.join(folder, 'docker-compose.yml'),
    '-f', path.join(folder, 'docker-compose.prod-http.yml'), 'config', '--format', 'json']));
}
const before = config(active);
const after = config(stage);
if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('Compose semantics changed; release refused');
if (!require(path.join(stage, 'ops/preflight.cjs')).validateCompose(after).insecureHttp) throw Error('Expected existing HTTP mode');
for (const file of ['nginx/nginx.prod-http.conf', 'nginx/security-headers-http.conf', 'nginx/19-site-config.sh']) {
  if (!fs.readFileSync(path.join(active, file)).equals(fs.readFileSync(path.join(stage, file)))) throw Error('Proxy template changed: ' + file);
}
const expected = fs.readdirSync(path.join(stage, 'server/db/migrations')).filter(name => name.endsWith('.js')).map(name => {
  const code = fs.readFileSync(path.join(stage, 'server/db/migrations', name), 'utf8');
  const match = code.match(/version:\s*['"]([^'"]+)['"]/);
  if (!match) throw Error('Cannot identify migration: ' + name);
  return match[1];
}).sort();
const probe = "const p=require('/app/src/config/db');p.query('SELECT version FROM schema_migrations').then(([r])=>console.log(JSON.stringify(r.map(x=>x.version).sort()))).catch(()=>process.exitCode=1).finally(()=>p.end())";
const installed = JSON.parse(run(['exec', 'sg-server', 'node', '-e', probe]));
if (JSON.stringify(expected) !== JSON.stringify(installed)) throw Error('Unexpected migration set; release refused');
console.log('PREFLIGHT_OK: identical Compose, proxy templates and migration set; existing HTTP retained');
NODE

fingerprint='const p=require(process.argv[1]);const entries=Object.entries(p.packages).filter(([k,v])=>k&&!v.dev).map(([k,v])=>[k,v.version,v.integrity]).sort();console.log(require("crypto").createHash("sha256").update(JSON.stringify(entries)).digest("hex"))'
expected=$(node -e "$fingerprint" "$STAGE/server/package-lock.json")
installed=$(docker exec sg-server node -e "$fingerprint" /app/package-lock.json)
[ "$expected" = "$installed" ] && [ -n "$expected" ] || exit 2
echo 'DEPENDENCIES_MATCH'
docker image tag "$OLD_SERVER" "soulsguide-server:rollback-$RELEASE"
docker image tag "$OLD_NGINX" "soulsguide-nginx:rollback-$RELEASE"

# 复用已安装的依赖和 FFmpeg。限制构建容器内存，不在 2G 机器上重装依赖。
DOCKER_BUILDKIT=0 docker build --pull=false --memory=128m --memory-swap=128m --build-arg "BASE_IMAGE=$OLD_SERVER" -f server/Release.Dockerfile -t "soulsguide-server:$RELEASE" .
docker run --rm --pull=never --network=none --memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=64 --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,nosuid,nodev,size=32m \
  --entrypoint sh "soulsguide-server:$RELEASE" -c 'node --test --test-concurrency=1 test/*.test.cjs'
DOCKER_BUILDKIT=0 docker build --pull=false --memory=128m --memory-swap=128m --build-arg "BASE_IMAGE=$OLD_NGINX" -f client/HomeLayout.Dockerfile -t "soulsguide-nginx:$RELEASE" .
docker run --rm --pull=never --memory=64m --memory-swap=64m -e SITE_HOST=116.62.158.251 --network soulsguide_default \
  --entrypoint sh "soulsguide-nginx:$RELEASE" -c '/docker-entrypoint.d/19-site-config.sh && nginx -t'
echo 'CANDIDATE_IMAGES_VERIFIED'

# 镜像继承历史 hash 资源；源目录也保留上一版资源，支持已打开页面的异步加载。
if [ -d "$ACTIVE/client/dist/assets" ]; then
  for file in "$ACTIVE"/client/dist/assets/*; do
    [ -f "$file" ] || continue
    name=${file##*/}
    [ -e "$STAGE/client/dist/assets/$name" ] || cp -p "$file" "$STAGE/client/dist/assets/$name"
  done
fi

cd "$ACTIVE"
echo 'BACKUP_MAINTENANCE_BEGIN'
ALLOW_BACKUP_DOWNTIME=YES BACKUP_RETENTION_DAYS=14 sh ops/backup.sh /opt/soulsguide-backup-readability-20261019
echo 'BACKUP_MAINTENANCE_END'
[ "$(docker inspect sg-server --format '{{.Image}}')" = "$OLD_SERVER" ] || exit 2
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$OLD_NGINX" ] || exit 2

mv "$ACTIVE" "$PREVIOUS"
moved_previous=1
mv "$STAGE" "$ACTIVE"
swapped=1
cd "$ACTIVE"
docker image tag "soulsguide-server:$RELEASE" soulsguide-server
docker image tag "soulsguide-nginx:$RELEASE" soulsguide-nginx
docker compose up -d --no-deps --no-build server nginx
attempt=0
until [ "$(docker inspect sg-server --format '{{.State.Health.Status}}')" = healthy ]; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 30 ] || exit 6
  sleep 2
done
attempt=0
until curl --max-time 10 -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q "$RELEASE"; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 10 ] || exit 6
  sleep 2
done
docker exec sg-nginx nginx -t
sed 's@  client/dist/@  /usr/share/nginx/html/@' dist-files.sha256 | docker exec -i sg-nginx sha256sum -c >/dev/null
sed -n 's@  server/@  /app/@p' source-files.sha256 | grep -vE '  /app/(Dockerfile|Release.Dockerfile|\.dockerignore|\.gitignore)$' | docker exec -i sg-server sha256sum -c >/dev/null
docker exec -i sg-server node < ops/verify-maintenance-20261018.cjs
[ "$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')" = "$MYSQL_BEFORE" ] || exit 7
[ "$(docker inspect sg-mysql --format '{{.State.Health.Status}}')" = healthy ] || exit 7
sha256sum -c source-files.sha256 >/dev/null
systemctl is-active soulsguide-backup.timer
complete=1
printf 'DEPLOY_OK=%s\nPREVIOUS_SOURCE=%s\n' "$RELEASE" "$PREVIOUS"
docker compose ps
