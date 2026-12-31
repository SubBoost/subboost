import { runBash } from "./selfhost-shell.test-helpers";

export function composeModel(hostIp: string | null = "127.0.0.1", published = "31000") {
  return JSON.stringify({ services: { app: { ports: [{ ...(hostIp ? { host_ip: hostIp } : {}), target: 3000, published, protocol: "tcp" }] } } }, null, 2);
}

type UpdateScenario = "matching" | "different" | "missing" | "current" | "handoff" | "handoff-fails";

interface UpdateOptions {
  binding?: string;
  hostIp?: string | null;
  succeeds?: boolean;
  noParser?: boolean;
  oldHost?: string | null;
  candidatePort?: string;
  oldPort?: string;
  envPort?: string;
}

export function firstUpdateScenario(scenario: UpdateScenario, options: UpdateOptions = {}) {
  const {
    binding = "", hostIp = binding || null, oldHost = binding || null,
    succeeds = ["matching", "current", "handoff"].includes(scenario), noParser = false,
    candidatePort = "31000", oldPort = "31000", envPort = "31000",
  } = options;
  return runBash(`
    set -Eeuo pipefail
    base="$(mktemp -d)"
    trap 'rm -rf "$base"' EXIT
    mkdir -p "$base/tmp" "$base/home" "$base/bin" "$base/release"
    export TMPDIR="$base/tmp" SUBBOOST_HOME="$base/home" SUBBOOST_BIN="$base/bin/subboost"
    unset SUBBOOST_MANAGER_HANDOFF; export DOCKER_LOG="$base/docker.log"
    ${["matching", "different", "missing"].includes(scenario) ? "export SUBBOOST_MANAGER_HANDOFF=1" : ""}
    export SUBBOOST_DOCTOR_HEALTH_ATTEMPTS=1 SUBBOOST_DOCTOR_HEALTH_INTERVAL_SECONDS=0
    cp local/scripts/subboost.sh "$base/manager"
    cp "$base/manager" "$base/release/manager"
    cp local/docker-compose.image.yml "$base/release/compose.yml"
    if [ '${scenario}' = different ]; then printf '# different manager\\n' >> "$base/release/manager"; fi
    if [ '${scenario}' = handoff ]; then echo 'echo release-manager-finished' >> "$base/release/manager"; fi
    if [ '${scenario}' = handoff-fails ]; then printf '#!/usr/bin/env bash\\necho RELEASE_STUB_EXECUTED\\nexit 37\\n' > "$base/release/manager"; fi
    cat > "$base/release/release.json" <<'JSON'
{"image":"new-image","composeUrl":"compose.yml","managerUrl":"manager"}
JSON
    printf '#!/usr/bin/env bash\\necho LEGACY_MANAGER_EXECUTED\\nexit 37\\n' > "$SUBBOOST_BIN"
    cp "$base/release/compose.yml" "$SUBBOOST_HOME/docker-compose.yml"
    release_url="file://$base/release/release.json"
    if [ '${scenario}' = missing ]; then release_url="file://$base/release/missing.json"; fi
    cat > "$SUBBOOST_HOME/.env" <<ENV
SUBBOOST_RELEASE_URL=$release_url
SUBBOOST_IMAGE=old-image
POSTGRES_DB=subboost
POSTGRES_USER=subboost
POSTGRES_PASSWORD=password
DATABASE_URL=postgresql://subboost:password@db:5432/subboost?schema=public
ENCRYPTION_KEY=key
JWT_SECRET=jwt
CRON_SECRET=cron
APP_URL=http://local.subboost.test:31000
SUBBOOST_PORT=${envPort}
ENV
    if [ -n '${binding}' ]; then printf 'SUBBOOST_BIND_ADDRESS=%s\\n' '${binding}' >> "$SUBBOOST_HOME/.env"; fi
    : > "$DOCKER_LOG"
    sudo() { if [ "$1" = chown ]; then return 0; fi; "$@"; }
    curl() { return 0; }
    docker() {
      printf '%s\\n' "$*" >> "$DOCKER_LOG"
      case "$1" in
        info) return 0 ;;
        inspect)
          case "$*" in
            *'{{.Image}}'*) printf 'sha256:old-image\\n' ;;
            *'.State.Status'*) printf 'running\\n' ;;
            *'.State.Health'*) printf 'healthy\\n' ;;
          esac
          return 0 ;;
        compose)
          case "$*" in
            *' config --services') printf 'app\\ndb\\ncron\\n' ;;
            *' config --format json')
              case "$*" in
                *candidate-compose.yml*) printf '%s\\n' '${composeModel(hostIp, candidatePort)}' ;;
                *) printf '%s\\n' '${composeModel(oldHost, oldPort)}' ;;
              esac ;;
            *' ps -q app') printf 'app-id\\n' ;;
            *' ps -q db') printf 'db-id\\n' ;;
            *' ps -q cron') printf 'cron-id\\n' ;;
            *'pg_dump -Fc'*) printf 'custom-dump' ;;
            *'pg_restore --list'*) cat >/dev/null ;;
          esac
          return 0 ;;
      esac
      return 0
    }
    export -f sudo curl docker
    ${noParser ? 'command() { if [ "$1" = -v ]; then case "$2" in python3|node|jq) return 1;; esac; fi; builtin command "$@"; }; export -f command' : ""}
    set +e
    bash "$base/manager" update
    status=$?
    set -e
    printf 'update-status=%s\\n' "$status"
    [ -z "$(find "$TMPDIR" -mindepth 1 -print -quit)" ]
    if [ '${succeeds ? "1" : "0"}' = 1 ]; then
      [ "$status" = 0 ]
      cmp -s "$base/release/manager" "$SUBBOOST_BIN"
      grep -qx 'APP_URL=http://local.subboost.test:31000' "$SUBBOOST_HOME/.env"
      grep -qx 'SUBBOOST_PORT=${envPort}' "$SUBBOOST_HOME/.env"
      if [ -n '${binding}' ]; then grep -qx 'SUBBOOST_BIND_ADDRESS=${binding}' "$SUBBOOST_HOME/.env"; else ! grep -q '^SUBBOOST_BIND_ADDRESS=' "$SUBBOOST_HOME/.env"; fi
      printf 'legacy-settings-preserved\\n'
    else
      [ "$status" != 0 ]
      ! grep -Eq ' (pull|stop|up)( |$)' "$DOCKER_LOG"
      grep -q LEGACY_MANAGER_EXECUTED "$SUBBOOST_BIN"
      printf 'stopped-before-docker\\n'
    fi
  `);
}
