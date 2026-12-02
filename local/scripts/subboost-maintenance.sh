# Loaded by subboost.sh in a source checkout, or embedded in the release manager.

backup_cmd() {
  load_env
  prepare_private_directory "$BACKUP_DIR"
  local stamp db_out env_out
  local -a sql_backups env_backups
  local i backup_retention_count
  backup_retention_count="${SUBBOOST_BACKUP_RETENTION_COUNT:-$DEFAULT_BACKUP_RETENTION_COUNT}"
  if ! [[ "$backup_retention_count" =~ ^[0-9]+$ ]] || (( backup_retention_count < 1 )); then
    die "SUBBOOST_BACKUP_RETENTION_COUNT must be a positive integer"
  fi
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  db_out="$BACKUP_DIR/subboost-$stamp.dump"
  env_out="$BACKUP_DIR/subboost-$stamp.env"
  create_verified_dump "$db_out"
  sudo_do install -m 600 "$ENV_FILE" "$env_out"
  grant_install_owner_read "$env_out"

  shopt -s nullglob
  sql_backups=("$BACKUP_DIR"/subboost-*.dump)
  env_backups=("$BACKUP_DIR"/subboost-*.env)
  shopt -u nullglob

  if [ ! -f "$WEB_UPDATE_OWNER" ]; then
    if ((${#sql_backups[@]} > 0)); then sudo_do chmod 600 "${sql_backups[@]}"; fi
    if ((${#env_backups[@]} > 0)); then sudo_do chmod 600 "${env_backups[@]}"; fi
  fi

  for ((i = 0; i < ${#sql_backups[@]} - backup_retention_count; i++)); do
    sudo_do rm -f -- "${sql_backups[$i]}"
  done
  for ((i = 0; i < ${#env_backups[@]} - backup_retention_count; i++)); do
    sudo_do rm -f -- "${env_backups[$i]}"
  done
  say "Backup written:"
  say "  $db_out"
  say "  $env_out"
}

root_controls_path() {
  local path="$1" metadata uid mode
  [ ! -L "$path" ] && metadata="$(stat -c '%u %a' -- "$path")" || return 1
  read -r uid mode <<< "$metadata"
  [ "$uid" = 0 ] && (( (8#$mode & 0022) == 0 ))
}

check_web_update_config() {
  # The unattended service accepts only the one-click environment fields and
  # literal assignments. In particular, sourcing it cannot run shell commands
  # or set Docker, Compose, or shell process options.
  local record key value literal='^[][a-zA-Z0-9_.:/@%?=+,-]*$'
  while IFS= read -r record || [ -n "$record" ]; do
    case "$record" in ''|\#*) continue ;; esac
    key="${record%%=*}"
    value="${record#*=}"
    case "$key" in
      SUBBOOST_IMAGE|SUBBOOST_CANDIDATE_IMAGE|SUBBOOST_RELEASE_URL|SUBBOOST_COMPOSE_URL|SUBBOOST_MANAGER_URL|\
      SUBBOOST_PORT|SUBBOOST_BIND_ADDRESS|SUBBOOST_BACKUP_RETENTION_COUNT|SUBBOOST_LOG_TAIL|APP_URL|TRUST_PROXY_HEADERS|\
      POSTGRES_DB|POSTGRES_USER|POSTGRES_PASSWORD|DATABASE_URL|ENCRYPTION_KEY|JWT_SECRET|CRON_SECRET|LOCAL_SETUP_TOKEN) ;;
      *) die "Unsupported environment setting for web updates: $key" ;;
    esac
    [[ "$record" = *=* && "$value" =~ $literal ]] ||
      die "Web updates require a literal value for $key."
  done < "$ENV_FILE"
}

official_web_update_asset() {
  local url="$1" filename="$2"
  local prefix='^https://github\.com/[Ss]ub[Bb]oost/subboost/releases/(download/v[0-9]+\.[0-9]+\.[0-9]+|latest/download)/'
  [[ "$url" == */"$filename" && "${url%/*}/" =~ ${prefix}$ ]]
}

check_web_update_release() {
  check_web_update_config
  load_env
  official_web_update_asset "${SUBBOOST_RELEASE_URL:-}" release.json &&
    official_web_update_asset "${SUBBOOST_COMPOSE_URL:-}" docker-compose.image.yml ||
    die "Web updates require the official stable release assets."
  prepare_temp_directory
  download_to_temp "$SUBBOOST_COMPOSE_URL" "$TMP_DIR/official-compose.yml"
  same_content "$COMPOSE_FILE" "$TMP_DIR/official-compose.yml" ||
    die "Web updates require an unmodified release Compose file."
}

check_web_update_host() {
  local path
  for path in /opt /usr /usr/local /usr/local/bin /usr/local/bin/subboost \
    "$SUBBOOST_HOME" "$ENV_FILE" "$COMPOSE_FILE" "$WEB_UPDATE_COMPOSE" "$WEB_UPDATE_OWNER" "$BACKUP_DIR"; do
    root_controls_path "$path" || die "Host web updates require root-controlled files: $path"
  done
  [ -f "$ENV_FILE" ] && [ -f "$COMPOSE_FILE" ] && [ -f "$WEB_UPDATE_COMPOSE" ] &&
    [ -f "$WEB_UPDATE_OWNER" ] && [ -d "$BACKUP_DIR" ] || die "Incomplete web update setup."
}

probe_install_owner_acl() {
  local directory="$1" uid="$2" probe identity outcome=0
  probe="$(mktemp -d -- "$directory/.subboost-acl.XXXXXXXXXX")" || return 1
  identity="$(temp_directory_identity "$probe")" || return 1
  (
    [ ! -L "$probe" ] && cd -- "$probe" &&
      [ "$(temp_directory_identity .)" = "$identity" ] &&
      root_controls_path . &&
      setfacl -m "u:$uid:r-x" -- .
  ) || outcome=1
  [ "$(temp_directory_identity "$probe")" = "$identity" ] && rmdir -- "$probe" || return 1
  return "$outcome"
}

prepare_managed_installation() {
  local uid backup path
  for path in /opt /usr /usr/local /usr/local/bin /usr/local/bin/subboost; do
    root_controls_path "$path" || die "Web updates require a root-controlled path: $path"
  done
  [ -d "$SUBBOOST_HOME" ] && [ ! -L "$SUBBOOST_HOME" ] &&
    [ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] &&
    [ -f "$COMPOSE_FILE" ] && [ ! -L "$COMPOSE_FILE" ] &&
    [ ! -L "$BACKUP_DIR" ] || die "Web updates require the standard installation layout."

  if [ -e "$WEB_UPDATE_OWNER" ] || [ -L "$WEB_UPDATE_OWNER" ]; then
    root_controls_path "$WEB_UPDATE_OWNER" || die "Invalid web update owner file."
    read -r uid < "$WEB_UPDATE_OWNER"
  else
    # The one-click installer assigns ownership of this directory to its caller.
    uid="$(stat -c '%u' -- "$SUBBOOST_HOME")"
  fi
  [[ "$uid" =~ ^[0-9]+$ ]] || die "Invalid installation owner."
  if [ "$uid" != 0 ]; then
    command -v setfacl >/dev/null || die "Install the acl package to preserve the installation owner's access."
    probe_install_owner_acl "$SUBBOOST_HOME" "$uid" ||
      die "Cannot preserve the installation owner's ACL in $SUBBOOST_HOME."
    if [ -d "$BACKUP_DIR" ]; then
      probe_install_owner_acl "$BACKUP_DIR" "$uid" ||
        die "Cannot preserve the installation owner's ACL in $BACKUP_DIR."
    fi
  fi

  # Enabling as root approves the existing local configuration. Replace the
  # files with fresh inodes so an open descriptor to an old file cannot edit
  # the configuration that the unattended service uses.
  prepare_temp_directory
  cp "$ENV_FILE" "$TMP_DIR/setup.env"
  cp "$COMPOSE_FILE" "$TMP_DIR/setup-compose.yml"
  (
    ENV_FILE="$TMP_DIR/setup.env"
    COMPOSE_FILE="$TMP_DIR/setup-compose.yml"
    check_web_update_release
    compose config >/dev/null
  )
  chown --no-dereference root:root "$SUBBOOST_HOME"
  chmod 700 "$SUBBOOST_HOME"
  [ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] &&
    [ -f "$COMPOSE_FILE" ] && [ ! -L "$COMPOSE_FILE" ] &&
    [ ! -L "$BACKUP_DIR" ] || die "The installation layout changed during setup."
  printf '%s\n' "$uid" > "$TMP_DIR/web-update-owner"
  atomic_install_file "$TMP_DIR/web-update-owner" "$WEB_UPDATE_OWNER" 644
  mkdir -p "$BACKUP_DIR"
  chown --no-dereference root:root "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  if [ "$uid" != 0 ]; then
    setfacl -b -- "$SUBBOOST_HOME" "$BACKUP_DIR"
    setfacl -m "u:$uid:r-x" -- "$SUBBOOST_HOME" "$BACKUP_DIR"
  fi
  atomic_install_file "$TMP_DIR/setup.env" "$ENV_FILE" 600
  atomic_install_file "$TMP_DIR/setup-compose.yml" "$COMPOSE_FILE" 644
  for backup in "$BACKUP_DIR"/subboost-*.{env,dump} "$BACKUP_DIR"/update-rollback-*.dump; do
    [ -f "$backup" ] && [ ! -L "$backup" ] && [ "$(stat -c '%h' -- "$backup")" = 1 ] || continue
    grant_install_owner_read "$backup"
  done
}

enable_web_update_cmd() {
  command -v systemctl >/dev/null && command -v systemd-tmpfiles >/dev/null &&
    command -v flock >/dev/null || die "Web updates require systemd and flock."
  prepare_managed_installation
  load_env

  cat > "$TMP_DIR/web-update-tmpfiles" <<'EOF'
d /run/subboost-web-update 0755 root root -
d /run/subboost-web-update/state 0755 root root -
f /run/subboost-web-update/state/status 0644 root root - idle
f /run/subboost-web-update/lock 0644 root root -
d /run/subboost-web-update/request 0700 1000 1000 -
EOF
  install -m 644 "$TMP_DIR/web-update-tmpfiles" /etc/tmpfiles.d/subboost-web-update.conf
  systemd-tmpfiles --create /etc/tmpfiles.d/subboost-web-update.conf

  cat > "$TMP_DIR/web-update-path" <<'EOF'
[Unit]
Description=Watch for a SubBoost web update request
After=systemd-tmpfiles-setup.service

[Path]
PathExists=/run/subboost-web-update/request/pending

[Install]
WantedBy=multi-user.target
EOF
  cat > "$TMP_DIR/web-update-service" <<'EOF'
[Unit]
Description=Update SubBoost using the installed manager
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=SUBBOOST_WEB_UPDATE=1
ExecStartPre=/usr/local/bin/subboost check-web-update-host
ExecStartPre=/bin/sh -ec 'test -f /run/subboost-web-update/request/pending && test ! -L /run/subboost-web-update/request/pending; install -m 0644 /dev/null /run/subboost-web-update/state/status.new; echo running > /run/subboost-web-update/state/status.new; mv /run/subboost-web-update/state/status.new /run/subboost-web-update/state/status'
ExecStart=/usr/local/bin/subboost update
ExecStopPost=/bin/sh -ec 'install -m 0644 /dev/null /run/subboost-web-update/state/status.new; if [ "$$SERVICE_RESULT" = success ]; then echo succeeded; else echo failed; fi > /run/subboost-web-update/state/status.new; rm -f /run/subboost-web-update/request/pending; mv /run/subboost-web-update/state/status.new /run/subboost-web-update/state/status'
EOF
  install -m 644 "$TMP_DIR/web-update-path" /etc/systemd/system/subboost-web-update.path
  install -m 644 "$TMP_DIR/web-update-service" /etc/systemd/system/subboost-web-update.service
  cat > "$TMP_DIR/web-update-compose" <<'EOF'
services:
  app:
    volumes:
      - /run/subboost-web-update/request:/run/subboost-web-update/request
      - /run/subboost-web-update/state:/run/subboost-web-update/state:ro
EOF
  [ ! -L "$WEB_UPDATE_COMPOSE" ] || die "Invalid web update Compose file."
  atomic_install_file "$TMP_DIR/web-update-compose" "$WEB_UPDATE_COMPOSE" 644
  check_web_update_host
  systemctl daemon-reload
  compose up -d --no-deps app
  systemctl enable --now subboost-web-update.path
  say "Web updates enabled in the administrator settings."
}

web_update_host() {
  is_root || die "Run sudo subboost $1."
  [ "$SUBBOOST_HOME" = "$DEFAULT_HOME" ] && [ -x /usr/local/bin/subboost ] ||
    die "Web updates require the default installed SubBoost manager and path."
  case "$1" in
    enable-web-update) enable_web_update_cmd ;;
    check-web-update-host) check_web_update_host; check_web_update_release ;;
  esac
}
