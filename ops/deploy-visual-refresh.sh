#!/bin/sh
# Frontend-only release; keep the running API, database and media volumes.
set -eu
umask 077
RELEASE=sg-20261009-visual-motion-r1
STAGE=/opt/soulsguide-visual-motion-20261009-r1
BACKUP=/opt/soulsguide-visual-motion-backup-20261009-r1
ACTIVE=/opt/soulsguide
EXPECTED_IMAGE=sha256:bce679b42f0eb6423bc0f87f0c415faae7cf51fb6efb598f93ba2cb08591b2d4
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml
[ "$(readlink -f "$ACTIVE")" = "$ACTIVE" ] || exit 2
[ "$(readlink -f "$STAGE")" = "$STAGE" ] || exit 2
[ ! -e "$BACKUP" ] || { echo 'Backup path already exists' >&2; exit 2; }
[ "$(docker inspect sg-nginx --format '{{.Image}}')" = "$EXPECTED_IMAGE" ] || { echo 'Live frontend changed since preflight' >&2; exit 2; }
cd "$STAGE"
sha256sum -c frontend-files.sha256 >/dev/null
grep -q "$RELEASE" client/dist/release.json
cd "$ACTIVE"
docker compose config --quiet
PREVIOUS_SERVER=$(docker inspect sg-server --format '{{.Id}} {{.Image}}')
PREVIOUS_MYSQL=$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')
docker image tag "$EXPECTED_IMAGE" "soulsguide-nginx:rollback-$RELEASE"
cd "$STAGE"
docker build --pull=false --build-arg "BASE_IMAGE=soulsguide-nginx:rollback-$RELEASE" \
  -f client/HomeLayout.Dockerfile -t "soulsguide-nginx:$RELEASE" .
docker run --rm --memory=128m -e SITE_HOST=116.62.158.251 --network soulsguide_default \
  --entrypoint sh "soulsguide-nginx:$RELEASE" -c '/docker-entrypoint.d/19-site-config.sh && nginx -t'
mkdir "$BACKUP"
printf '%s\n' "$EXPECTED_IMAGE" > "$BACKUP/nginx-image-id"
printf '%s\n%s\n' "$PREVIOUS_SERVER" "$PREVIOUS_MYSQL" > "$BACKUP/unchanged-services"
cp -a "$ACTIVE/client/dist" "$BACKUP/dist"
# Directory snapshots make source rollback exact, including newly added components.
for directory in src public checks; do
  cp -a "$ACTIVE/client/$directory" "$BACKUP/$directory"
done
cp -p "$ACTIVE/client/package.json" "$BACKUP/package.json"
cp -p "$ACTIVE/client/package-lock.json" "$BACKUP/package-lock.json"
swapped=0
source_swapped=0
complete=0
rollback() {
  status=$?
  trap - EXIT
  if [ "$swapped" = 1 ] && [ "$complete" = 0 ]; then
    echo 'Frontend acceptance failed; restoring previous frontend' >&2
    docker image tag "soulsguide-nginx:rollback-$RELEASE" soulsguide-nginx
    if [ "$source_swapped" = 1 ]; then
      for directory in src public checks; do
        if [ -d "$BACKUP/$directory-live" ]; then
          [ ! -d "$ACTIVE/client/$directory" ] || mv "$ACTIVE/client/$directory" "$BACKUP/$directory-failed"
          mv "$BACKUP/$directory-live" "$ACTIVE/client/$directory"
        fi
      done
      cp -p "$BACKUP/package.json" "$ACTIVE/client/package.json"
      cp -p "$BACKUP/package-lock.json" "$ACTIVE/client/package-lock.json"
    fi
    cp -a "$BACKUP/dist/." "$ACTIVE/client/dist/"
    cd "$ACTIVE"
    docker compose up -d --no-deps --no-build nginx || status=1
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' HUP INT TERM
swapped=1
docker image tag "soulsguide-nginx:$RELEASE" soulsguide-nginx
cd "$ACTIVE"
docker compose up -d --no-deps --no-build nginx
attempt=0
until curl -fsS -H 'Host: 116.62.158.251' http://127.0.0.1/release.json | grep -q "$RELEASE"; do
  attempt=$((attempt+1)); [ "$attempt" -lt 20 ] || exit 6; sleep 1
done
docker compose exec -T nginx nginx -t
for resource in / /login /post/27 '/?sort=hot&page=2' /api/games '/api/posts?pageSize=16&sort=hot&page=2' /api/posts/27; do
  curl -fsS -H 'Host: 116.62.158.251' "http://127.0.0.1$resource" >/dev/null
done
[ "$(docker inspect sg-server --format '{{.Id}} {{.Image}}')" = "$PREVIOUS_SERVER" ] || exit 7
[ "$(docker inspect sg-mysql --format '{{.Id}} {{.Image}}')" = "$PREVIOUS_MYSQL" ] || exit 7
cp -a "$STAGE/client/dist/." "$ACTIVE/client/dist/"
source_swapped=1
for directory in src public checks; do
  mv "$ACTIVE/client/$directory" "$BACKUP/$directory-live"
  cp -a "$STAGE/client/$directory" "$ACTIVE/client/$directory"
done
cp -p "$STAGE/client/package.json" "$ACTIVE/client/package.json"
cp -p "$STAGE/client/package-lock.json" "$ACTIVE/client/package-lock.json"
cp -p "$STAGE/client/HomeLayout.Dockerfile" "$ACTIVE/client/HomeLayout.Dockerfile"
cp -p "$STAGE/ops/deploy-visual-refresh.sh" "$ACTIVE/ops/deploy-visual-refresh.sh"
cp -p "$STAGE/frontend-files.sha256" "$BACKUP/frontend-files.sha256"
complete=1
printf 'FRONTEND_DEPLOY_OK=%s\nBACKUP=%s\n' "$RELEASE" "$BACKUP"
docker compose ps
