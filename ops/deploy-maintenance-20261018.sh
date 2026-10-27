#!/bin/sh
# 固定版本的一次性发布记录，不是可重复执行的通用部署入口。
# 仅追加迁移；应用回滚不恢复旧业务数据。下方镜像指纹和发布标识必须保持原样。
set -eu
umask 077
RELEASE=sg-20261018-maintenance-r2
STAGE=/opt/soulsguide-release-20261018-maintenance-r2
ACTIVE=/opt/soulsguide
PREVIOUS=/opt/soulsguide-previous-20261018-maintenance-r2
OLD_SERVER=sha256:8ca1be1ed1828cea2eff3ff85d57e6609f4035e227164d717c67761c20a3beae
OLD_NGINX=sha256:6bc91df1e68fc778a829ec262acca423e9ca136052baf797fab3a0039eb2df0b
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml
for folder in "$ACTIVE" "$STAGE"; do
  [ "$(readlink -f "$folder")" = "$folder" ] || exit 2
done
[ ! -e "$PREVIOUS" ] || exit 2
[ "$(docker inspect sg-server --format '{{.Image}}')" = "$OLD_SERVER" ] || exit 2
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$OLD_NGINX" ] || exit 2
curl -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q sg-20261010-gold-accent-r1
MYSQL_BEFORE=$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')
cd "$STAGE"
sha256sum -c source-files.sha256 >/dev/null
sha256sum -c dist-files.sha256 >/dev/null
grep -q "$RELEASE" client/dist/release.json
for config in docker-compose.yml docker-compose.prod-http.yml ops/backup.sh server/package-lock.json; do
  cmp "$ACTIVE/$config" "$STAGE/$config" || {
    echo "Unexpected deployment config/dependency difference: $config" >&2
    exit 2
  }
done
cp "$ACTIVE/.env" "$STAGE/.env"
chmod 600 "$STAGE/.env"
docker image tag "$OLD_SERVER" "soulsguide-server:rollback-$RELEASE"
docker image tag "$OLD_NGINX" "soulsguide-nginx:rollback-$RELEASE"
docker compose config --quiet
docker compose config --format json | docker run --rm -i --user=0 --network=none --cap-drop=ALL --security-opt=no-new-privileges --memory=128m \
  -v "$STAGE:/release:ro" --entrypoint node "$OLD_SERVER" -e 'let data="";process.stdin.on("data",x=>data+=x);process.stdin.on("end",()=>{require("/release/ops/preflight.cjs").validateCompose(JSON.parse(data));console.log("PREFLIGHT_OK")})'
fingerprint='const p=require(process.argv[1]);const entries=Object.entries(p.packages).filter(([k,v])=>k&&!v.dev).map(([k,v])=>[k,v.version,v.integrity]).sort();console.log(require("crypto").createHash("sha256").update(JSON.stringify(entries)).digest("hex"))'
expected=$(docker run --rm --memory=128m -v "$STAGE/server/package-lock.json:/candidate-lock.json:ro" --entrypoint node "$OLD_SERVER" -e "$fingerprint" /candidate-lock.json)
installed=$(docker exec sg-server node -e "$fingerprint" /app/package-lock.json)
[ "$expected" = "$installed" ] && [ -n "$expected" ] || exit 2
docker build --pull=false --build-arg "BASE_IMAGE=$OLD_SERVER" -f server/Release.Dockerfile -t "soulsguide-server:$RELEASE" .
docker run --rm --network=none --memory=192m --cpus=1 --cap-drop=ALL --security-opt=no-new-privileges \
  --entrypoint npm "soulsguide-server:$RELEASE" run test:unit
docker build --pull=false --build-arg "BASE_IMAGE=$OLD_NGINX" -f client/HomeLayout.Dockerfile -t "soulsguide-nginx:$RELEASE" .
docker run --rm --memory=128m -e SITE_HOST=116.62.158.251 --network soulsguide_default \
  --entrypoint sh "soulsguide-nginx:$RELEASE" -c '/docker-entrypoint.d/19-site-config.sh && nginx -t'
# Retain source copies of hashed assets as well as the inherited image's assets.
if [ -d "$ACTIVE/client/dist/assets" ]; then
  for file in "$ACTIVE"/client/dist/assets/*; do
    [ -f "$file" ] || continue
    name=${file##*/}
    [ -e "$STAGE/client/dist/assets/$name" ] || cp -p "$file" "$STAGE/client/dist/assets/$name"
  done
fi
cd "$ACTIVE"
# Dedicated release backup: do not prune the existing daily-backup repository.
ALLOW_BACKUP_DOWNTIME=YES BACKUP_RETENTION_DAYS=14 sh ops/backup.sh /opt/soulsguide-backup-maintenance-20261018
swapped=0
moved_previous=0
complete=0
rollback() {
  status=$?
  trap - EXIT
  if [ "$moved_previous" = 1 ] && [ "$complete" = 0 ]; then
    docker image tag "$OLD_SERVER" soulsguide-server
    docker image tag "$OLD_NGINX" soulsguide-nginx
    if [ "$swapped" = 1 ]; then
      mv "$ACTIVE" "$STAGE"
    fi
    mv "$PREVIOUS" "$ACTIVE"
    cd "$ACTIVE"
    docker compose up -d --no-deps --no-build server nginx || status=1
    echo 'APPLICATION_ROLLBACK: additive indexes retained; business database was not restored.' >&2
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' HUP INT TERM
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
  attempt=$((attempt+1))
  [ "$attempt" -lt 40 ] || exit 6
  sleep 2
done
attempt=0
until curl -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q "$RELEASE"; do
  attempt=$((attempt+1))
  [ "$attempt" -lt 15 ] || exit 6
  sleep 2
done
docker exec sg-nginx nginx -t
sed 's@  client/dist/@  /usr/share/nginx/html/@' dist-files.sha256 | docker exec -i sg-nginx sha256sum -c >/dev/null
sed -n 's@  server/@  /app/@p' source-files.sha256 | grep -vE '  /app/(Dockerfile|Release.Dockerfile|\.dockerignore)$' | docker exec -i sg-server sha256sum -c >/dev/null
docker exec -i sg-server node < ops/verify-maintenance-20261018.cjs
[ "$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')" = "$MYSQL_BEFORE" ] || exit 7
[ "$(docker inspect sg-mysql --format '{{.State.Health.Status}}')" = healthy ] || exit 7
sha256sum -c source-files.sha256 >/dev/null
systemctl is-active soulsguide-backup.timer
complete=1
printf 'DEPLOY_OK=%s\nPREVIOUS_SOURCE=%s\n' "$RELEASE" "$PREVIOUS"
docker compose ps
