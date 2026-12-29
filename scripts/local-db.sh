#!/bin/sh
set -eu
network=trippy-loopback
option=com.docker.network.bridge.host_binding_ipv4
if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create --driver bridge --opt "$option=127.0.0.1" "$network" >/dev/null
fi
binding=$(docker network inspect "$network" --format '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}')
[ "$binding" = 127.0.0.1 ] || { echo "Expected a loopback-only Docker network." >&2; exit 1; }
supabase start --network-id "$network" -x realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >/dev/null
docker port supabase_db_trippy 5432/tcp
docker port supabase_kong_trippy 8000/tcp
if docker port supabase_db_trippy 5432/tcp | grep -qv '^127\.0\.0\.1:' || docker port supabase_kong_trippy 8000/tcp | grep -qv '^127\.0\.0\.1:'; then
  if [ "${GITHUB_ACTIONS:-}" != true ] || [ "${RUNNER_ENVIRONMENT:-}" != github-hosted ]; then
    echo "Docker exposed Supabase beyond loopback. Stopping the stack and keeping local data. Check Docker port binding before retrying." >&2
    supabase stop
    exit 1
  fi
fi
