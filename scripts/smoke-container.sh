#!/usr/bin/env bash
set -euo pipefail
name="pu-fixture-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
volume="$name-data"
image="$name:local"
cleanup(){ docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true; docker image rm "$image" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker build --tag "$image" .
docker volume create "$volume" >/dev/null
docker run --detach --name "$name" --read-only --tmpfs /tmp:size=64m,mode=1777 --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1024m --cpus 1 --mount "type=volume,source=$volume,target=/var/lib/private-universe" -e TELEGRAM_BOT_ID=12345678 -e AUTHOR_ID=111111 -e APP_ORIGIN=https://example.invalid -e MEDIA_QUOTA_GIB=1 -e MIN_FREE_GIB=1 "$image" >/dev/null
for i in $(seq 1 30); do
  if docker exec "$name" node -e "fetch('http://127.0.0.1:8780/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    docker exec "$name" node -e "Promise.all([fetch('http://127.0.0.1:8780/api/phones'),fetch('http://127.0.0.1:8780/')]).then(([a,b])=>{if(a.status!==401||!b.ok||process.getuid()===0)process.exit(1)}).catch(()=>process.exit(1))"
    echo 'Isolated container smoke PASS (synthetic identities, non-root, unauthorized access denied)'
    exit 0
  fi
  sleep 1
done
echo 'Container did not become ready' >&2
exit 1
