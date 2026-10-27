#!/bin/sh
# Immutable frontend-only release; inherit proxy config and retain old hashed assets.
set -eu
umask 077
RELEASE=sg-20261010-gold-accent-r1
PREVIOUS_RELEASE=sg-20261009-visual-motion-r1
STAGE=/opt/soulsguide-gold-accent-20261010-r1
BACKUP=/opt/soulsguide-gold-accent-backup-20261010-r1
ACTIVE=/opt/soulsguide
EXPECTED_IMAGE=sha256:748b0cd10d4c64d1ab0421beccc85d55b07657264f16cf1ccc3693806de3cba8
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml
[ "$(readlink -f "$ACTIVE")" = "$ACTIVE" ] || exit 2
[ "$(readlink -f "$STAGE")" = "$STAGE" ] || exit 2
[ ! -e "$BACKUP" ] || { echo 'Backup path already exists' >&2; exit 2; }
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$EXPECTED_IMAGE" ] || { echo 'Live frontend changed since preflight' >&2; exit 2; }
curl -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q "$PREVIOUS_RELEASE"
cd "$STAGE"
sha256sum -c frontend-files.sha256 >/dev/null
grep -q "$RELEASE" client/dist/release.json
cd "$ACTIVE"
sha256sum -c "$STAGE/baseline-source-files.sha256" >/dev/null
docker compose config --quiet
PREVIOUS_SERVER=$(docker inspect sg-server --format '{{.Id}} {{.Image}}')
PREVIOUS_MYSQL=$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')
docker image tag "$EXPECTED_IMAGE" "soulsguide-nginx:rollback-$RELEASE"
cd "$STAGE"
docker build --pull=false --build-arg "BASE_IMAGE=soulsguide-nginx:rollback-$RELEASE" \
  -f client/HomeLayout.Dockerfile -t "soulsguide-nginx:$RELEASE" .
docker run --rm --memory=128m -e SITE_HOST=116.62.158.251 --network soulsguide_default \
  --entrypoint sh "soulsguide-nginx:$RELEASE" -c '/docker-entrypoint.d/19-site-config.sh && nginx -t'
# Validate again before replacing a live container or source file.
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$EXPECTED_IMAGE" ] || exit 2
cd "$ACTIVE"
sha256sum -c "$STAGE/baseline-source-files.sha256" >/dev/null
mkdir "$BACKUP"
mkdir -p "$BACKUP/client/src/assets" "$BACKUP/client/checks"
printf '%s\n' "$EXPECTED_IMAGE" > "$BACKUP/nginx-image-id"
printf '%s\n%s\n' "$PREVIOUS_SERVER" "$PREVIOUS_MYSQL" > "$BACKUP/unchanged-services"
cp -a "$ACTIVE/client/dist" "$BACKUP/dist"
cp -p "$ACTIVE/client/src/assets/motion.css" "$BACKUP/client/src/assets/motion.css"
cp -p "$ACTIVE/client/checks/result-motion.test.mjs" "$BACKUP/client/checks/result-motion.test.mjs"
cp -p "$STAGE/frontend-files.sha256" "$BACKUP/frontend-files.sha256"
cp -p "$STAGE/source-files.sha256" "$BACKUP/source-files.sha256"
swapped=0
complete=0
rollback() {
  status=$?
  trap - EXIT
  if [ "$swapped" = 1 ] && [ "$complete" = 0 ]; then
    echo 'Frontend acceptance failed; restoring previous image and source' >&2
    docker image tag "soulsguide-nginx:rollback-$RELEASE" soulsguide-nginx || status=1
    cp -p "$BACKUP/client/src/assets/motion.css" "$ACTIVE/client/src/assets/motion.css" || status=1
    cp -p "$BACKUP/client/checks/result-motion.test.mjs" "$ACTIVE/client/checks/result-motion.test.mjs" || status=1
    cp -a "$BACKUP/dist/." "$ACTIVE/client/dist/" || status=1
    cd "$ACTIVE"
    docker compose up -d --no-deps --no-build nginx || status=1
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' HUP INT TERM
swapped=1
docker image tag "soulsguide-nginx:$RELEASE" soulsguide-nginx
docker compose up -d --no-deps --no-build nginx
attempt=0
until curl -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q "$RELEASE"; do
  attempt=$((attempt+1)); [ "$attempt" -lt 20 ] || exit 6; sleep 1
done
docker compose exec -T nginx nginx -t
# Check every new dist file inside the actual serving container.
sed 's@  client/dist/@  /usr/share/nginx/html/@' "$STAGE/dist-files.sha256" \
  | docker exec -i sg-nginx sha256sum -c >/dev/null
for resource in / /login /register /post/27 '/?game=1' /api/games '/api/posts?pageSize=15&sort=hot&page=1' /api/posts/27; do
  curl -fsS -H 'Host: 116.62.158.251' "http://127.0.0.1$resource" >/dev/null
done
[ "$(docker inspect sg-server --format '{{.Id}} {{.Image}}')" = "$PREVIOUS_SERVER" ] || exit 7
[ "$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')" = "$PREVIOUS_MYSQL" ] || exit 7
[ "$(docker inspect sg-server --format '{{.State.Health.Status}}')" = healthy ] || exit 7
[ "$(docker inspect sg-mysql --format '{{.State.Health.Status}}')" = healthy ] || exit 7
# Retain old hashed assets for already-open browsers; replace current entry/metadata.
cp -a "$STAGE/client/dist/." "$ACTIVE/client/dist/"
cp -p "$STAGE/client/src/assets/motion.css" "$ACTIVE/client/src/assets/motion.css"
cp -p "$STAGE/client/checks/result-motion.test.mjs" "$ACTIVE/client/checks/result-motion.test.mjs"
cd "$ACTIVE"
sha256sum -c "$STAGE/source-files.sha256" >/dev/null
complete=1
printf 'FRONTEND_DEPLOY_OK=%s\nBACKUP=%s\n' "$RELEASE" "$BACKUP"
docker compose ps
