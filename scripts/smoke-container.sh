#!/usr/bin/env bash
set -euo pipefail
name="pu-fixture-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
volume="$name-data"
image="$name:local"
context=$(mktemp -d)
cleanup(){ rm -rf -- "$context"; docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true; docker image rm "$image" >/dev/null 2>&1 || true; }
trap cleanup EXIT
# Exercise an operator checkout with umask 077 without mutating the checkout.
git archive HEAD | tar -xf - -C "$context"
chmod -R go-rwx "$context/server" "$context/public"
chmod go-rwx "$context/package.json" "$context/package-lock.json"
docker build --tag "$image" "$context"
for uid in 1000 10001; do
  docker run --rm --network none --read-only --user "$uid:$uid" --cap-drop ALL --security-opt no-new-privileges "$image" node --input-type=module -e 'import {createRelayTransport} from "./server/storage-relay.mjs";import {accessSync,constants} from "node:fs";accessSync("/app/public/index.html",constants.R_OK);if(process.getuid()===0)process.exit(1)'
done
docker run --rm --network none --read-only --tmpfs /tmp:size=64m,mode=1777 --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1024m --cpus 1 "$image" node --input-type=module -e 'import {execFileSync} from "node:child_process";import {mkdtempSync,readFileSync,rmSync} from "node:fs";import {join} from "node:path";import {inspectVideo} from "./server/video.mjs";const dir=mkdtempSync("/tmp/pu-smoke-");try{const file=join(dir,"fixture.mp4");execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=gray:s=64x96:r=10","-t","1","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-threads","1",file],{timeout:15000});const info=await inspectVideo(readFileSync(file));if(info.mime!=="video/mp4"||!info.thumb.length)process.exitCode=1;}finally{rmSync(dir,{recursive:true,force:true});}'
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
