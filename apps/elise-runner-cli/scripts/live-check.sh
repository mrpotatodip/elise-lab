#!/usr/bin/env bash
set -u

GROUPS_ALL="read scopes triage comments manage budget key scan"
ELISE_BIN=${ELISE_BIN:-elise}
ONLY=""
WRITE=0
WITH_KEY=0
WITH_SCAN=0
YES=0
FORCE_KEY=0
LEAVE_TRIAGED=0
PASSES=0
FAILS=0
SKIPS=0
CLEAN_FAIL=0
OUT=""
ERR=""
CODE=0
ERRF=""
FP=""
ELISE_REPO_ID=""
FTITLE=""
FSTATE=""
FNOTE=""
FOUND=0
FIRST_RUN=0
BUDGET=""
ALLOW=""
SECRETS=()

U_PROJECT_ID=""
U_REPO_REMOVED=0
U_MOVED=0
U_ORIG_PROJECT=""
U_BUDGET=""
U_COMMENT=""
U_TRIAGE_STATUS=""
U_TRIAGE_NOTE=""

usage() {
  cat <<'EOF'
Usage: live-check.sh [options]

Runs the Elise CLI against a live throwaway Account with --json and checks
the exit codes and documented fields. One PASS, FAIL or SKIP line per check,
a summary, and a non-zero exit when any check failed. It never prints a token
or the Anthropic key.

Environment:
  ELISE_ADMIN_TOKEN   CLI access with scope admin (required)
  ELISE_READ_TOKEN    CLI access with scope read (required)
  ELISE_REPO          a throwaway repo already added to the throwaway
                      Account: URL or owner/name (required)
  ELISE_START_TOKEN   CLI access with scope start (optional; the start
                      check of the scopes group is skipped without it)
  ELISE_ANTHROPIC_KEY a key for the key group (only with --with-key)
  ELISE_BIN           the elise binary (default: elise)
  ELISE_BRANCH        a branch of ELISE_REPO for `branches add`
                      (default: the repo's default branch)
  ELISE_FINDING       a fingerprint prefix: the finding the triage and
                      comments groups use (default: the first one)

Options:
  --only GROUP[,GROUP]  run only these groups
  --write               allow the groups that change the Account
                        (manage, budget) and the writes that cannot be
                        undone with the CLI (dismissing a Signal)
  --with-key            run the key group (needs ELISE_ANTHROPIC_KEY)
  --force-key           run the key group even when the Account already
                        has its own key (key remove deletes it)
  --with-scan           run the scan group: starts a real Scan and spends
                        real money
  --yes                 confirm the cost of --with-scan
  --leave-triaged       allow the triage save check on a finding that is
                        open: the CLI cannot reopen a finding, so it stays
                        decided (an accepted risk with a short reason)
  --help                show this text

Groups (default: all except key and scan):
  read       findings, comments, signals, usage, key status, repos,
             repo, projects list
  scopes     the read token must be refused with needs_scope (exit 2)
             on every admin and start command
  triage     list a finding; no reason exits 2; a thin reason warns and
             saves; the original decision is put back (needs --write
             for the save)
  comments   add, edit, delete and read back a comment; dismiss a Signal
             when one exists (needs --write)
  manage     projects create, rename, delete, repos move, remove, restore
             and branches add on ELISE_REPO, undone even on failure
             (needs --write)
  budget     set the monthly budget one dollar higher, then put the exact
             original back (needs --write)
  key        key set from stdin, key status, key remove (--with-key)
  scan       elise scan --wait --fail-on critical at the quick profile
             (--with-scan --yes)

Exit: 0 when no check failed, 1 when one failed, 2 on a usage error.
EOF
}

die() {
  printf 'live-check: %s\n' "$1" >&2
  exit 2
}

redact() {
  local s=$1 v
  for v in "${SECRETS[@]}"; do
    [ -n "$v" ] && s=${s//"$v"/[redacted]}
  done
  printf '%s' "$s"
}

pass() {
  PASSES=$((PASSES + 1))
  printf 'PASS %s\n' "$1"
}

skip() {
  SKIPS=$((SKIPS + 1))
  printf 'SKIP %s: %s\n' "$1" "$2"
}

fail() {
  FAILS=$((FAILS + 1))
  printf 'FAIL %s\n' "$1"
  printf '     exit=%s stdout=%s stderr=%s\n' "$CODE" "$(redact "${OUT:0:400}")" "$(redact "${ERR:0:300}")"
}

scan_for_secrets() {
  local v
  for v in "${SECRETS[@]}"; do
    [ -n "$v" ] || continue
    case $OUT$ERR in
      *"$v"*)
        OUT=$(redact "$OUT")
        ERR=$(redact "$ERR")
        fail "no secret in the output of: $LAST"
        ;;
    esac
  done
}

cli() {
  local tok=$1
  shift
  LAST=$1
  OUT=$(ELISE_TOKEN=$tok "$ELISE_BIN" "$@" --json </dev/null 2>"$ERRF")
  CODE=$?
  ERR=$(<"$ERRF")
  scan_for_secrets
}

cli_in() {
  local tok=$1 input=$2
  shift 2
  LAST=$1
  OUT=$(printf '%s' "$input" | env -u ELISE_ANTHROPIC_KEY ELISE_TOKEN="$tok" "$ELISE_BIN" "$@" --json 2>"$ERRF")
  CODE=$?
  ERR=$(<"$ERRF")
  scan_for_secrets
}

jqt() {
  jq -e "$@" <<<"$OUT" >/dev/null 2>&1
}

jqr() {
  jq -r "$@" <<<"$OUT" 2>/dev/null
}

expect() {
  local name=$1 want=$2 filter=$3
  shift 3
  if [ "$CODE" = "$want" ] && jqt "$@" "$filter"; then
    pass "$name"
  else
    fail "$name"
  fi
}

expect_ok() {
  local name=$1 filter=$2
  shift 2
  expect "$name" 0 ".ok == true and ($filter)" "$@"
}

expect_err() {
  local name=$1 want=$2 code=$3
  expect "$name" "$want" '.ok == false and .error.code == $c' --arg c "$code"
}

needs_scope() {
  local name=$1 tok=$2
  shift 2
  cli "$tok" "$@"
  expect_err "$name is refused with needs_scope" 2 needs_scope
}

resolve_repo_id() {
  local want=${ELISE_REPO%/}
  want=${want%.git}
  cli "$ELISE_READ_TOKEN" repos
  [ "$CODE" = 0 ] || die "cannot list the repos of the Account (exit $CODE): $(redact "${ERR:0:200}")"
  local ids
  ids=$(jqr --arg r "$want" '.repos[] | select(.name == $r or ((.url // "" | sub("/$"; "") | sub("\\.git$"; "")) == $r)) | .id')
  [ -n "$ids" ] || die "ELISE_REPO ($ELISE_REPO) matches no repo of the Account by its exact name or URL: see \`elise repos --json\`"
  case $ids in
    *$'\n'*) die "ELISE_REPO ($ELISE_REPO) matches more than one repo: give the URL" ;;
  esac
  ELISE_REPO_ID=$ids
}

repo_listed() {
  jq -e --arg id "$ELISE_REPO_ID" 'any(.repos[]; .id == $id)' <<<"$OUT" >/dev/null 2>&1
}

pick_finding() {
  [ "$FIRST_RUN" = 1 ] && return
  FIRST_RUN=1
  cli "$ELISE_READ_TOKEN" findings --repo "$ELISE_REPO"
  [ "$CODE" = 0 ] || return
  FP=$(jqr --arg p "${ELISE_FINDING:-}" '[.findings[] | select(.status != "rejected" and (.fingerprint | length) == 64 and (.fingerprint | startswith($p)))][0].fingerprint // empty')
  [ -n "$FP" ] || return
  FOUND=1
  FTITLE=$(jqr --arg f "$FP" '.findings[] | select(.fingerprint == $f) | .title // ""')
  FSTATE=$(jqr --arg f "$FP" '.findings[] | select(.fingerprint == $f) | .triage.status // "open"')
  FNOTE=$(jqr --arg f "$FP" '.findings[] | select(.fingerprint == $f) | .triage.note // ""')
}

group_read() {
  printf '== read\n'
  cli "$ELISE_READ_TOKEN" findings --repo "$ELISE_REPO"
  expect_ok "findings lists the repo's findings" '(.findings | type == "array") and has("scanId") and all(.findings[]; has("fingerprint") and has("status") and has("title"))'

  cli "$ELISE_READ_TOKEN" usage
  expect_ok "usage shows the month, the budget and the spend" '.usage | (.month | test("^[0-9]{4}-[0-9]{2}$")) and (.budgetUsd | type == "number") and (.spentUsd | type == "number") and (.reservedUsd | type == "number") and (.remainingUsd | type == "number") and (.tokens | has("input") and has("output"))'
  BUDGET=$(jqr '.usage.budgetUsd // empty')
  ALLOW=$(jqr '.usage.allowanceUsd // empty')

  cli "$ELISE_READ_TOKEN" repos
  expect_ok "repos lists ELISE_REPO" '.repos | type == "array" and all(.[]; has("id") and has("name") and has("provider") and has("branches"))'
  if [ "$CODE" = 0 ]; then
    if repo_listed; then pass "ELISE_REPO is in the Account"; else fail "ELISE_REPO is in the Account"; fi
  fi

  cli "$ELISE_READ_TOKEN" repo "$ELISE_REPO"
  expect_ok "repo shows the repo, its branches and its verdict" '(.repo.id | type == "string") and (.branches | type == "array") and has("verdict")'

  cli "$ELISE_READ_TOKEN" projects list
  expect_ok "projects list shows each Project with its repo count" '.projects | type == "array" and all(.[]; (.id | type == "string") and (.name | type == "string") and (.repos | type == "number"))'

  cli "$ELISE_ADMIN_TOKEN" key status
  expect_ok "key status says platform or account" '.key | (.source | IN("platform", "account")) and has("lastFour") and has("updatedAt")'

  cli "$ELISE_ADMIN_TOKEN" signals --repo "$ELISE_REPO"
  expect_ok "signals lists the repo's Signals" '(.repo.id | type == "string") and (.signals | type == "array") and all(.signals[]; (.id | type == "string") and (.kind | IN("duplicate", "weak_reason")))'

  pick_finding
  if [ "$FOUND" = 1 ]; then
    cli "$ELISE_ADMIN_TOKEN" comments "$FP" --repo "$ELISE_REPO"
    expect_ok "comments reads the thread of a finding" '(.finding.fingerprint == $f) and (.events | type == "array")' --arg f "$FP"
  else
    skip "comments reads the thread of a finding" "ELISE_REPO has no finding to read"
  fi
}

group_scopes() {
  printf '== scopes\n'
  local ghost="live-check-ghost/not-a-repo-$$" project="live-check-ghost-project-$$"
  local zero uuid
  zero=$(printf '%064d' 0)
  uuid="00000000-0000-4000-8000-000000000000"

  needs_scope "key status" "$ELISE_READ_TOKEN" key status
  needs_scope "key remove" "$ELISE_READ_TOKEN" key remove --yes
  cli_in "$ELISE_READ_TOKEN" "sk-ant-api03-livecheck0000000000000000000000000000000000" key set
  expect_err "key set is refused with needs_scope" 2 needs_scope
  if [ -n "$BUDGET" ]; then
    needs_scope "usage budget set" "$ELISE_READ_TOKEN" usage budget set "$BUDGET"
  else
    skip "usage budget set is refused with needs_scope" "the current budget is unknown (run the read group first)"
  fi
  needs_scope "signals settings" "$ELISE_READ_TOKEN" signals settings
  needs_scope "repos remove" "$ELISE_READ_TOKEN" repos remove "$ghost" --yes
  needs_scope "archives rename" "$ELISE_READ_TOKEN" archives rename live-check-ghost-app ghost
  needs_scope "repos restore" "$ELISE_READ_TOKEN" repos restore "$ghost"
  needs_scope "repos move" "$ELISE_READ_TOKEN" repos move "$ghost" --none
  needs_scope "projects create" "$ELISE_READ_TOKEN" projects create "$project"
  needs_scope "projects rename" "$ELISE_READ_TOKEN" projects rename "$project" "$project-2"
  needs_scope "projects delete" "$ELISE_READ_TOKEN" projects delete "$project" --yes

  needs_scope "scan" "$ELISE_READ_TOKEN" scan "$ghost" --yes
  needs_scope "stop" "$ELISE_READ_TOKEN" stop 00000000
  needs_scope "resume" "$ELISE_READ_TOKEN" resume 00000000
  needs_scope "repos add" "$ELISE_READ_TOKEN" repos add "$ghost"
  needs_scope "branches add" "$ELISE_READ_TOKEN" branches add "$ghost" main
  needs_scope "archives remove" "$ELISE_READ_TOKEN" archives remove live-check-ghost-app ghost --yes
  needs_scope "triage" "$ELISE_READ_TOKEN" triage "$zero" --status fixed
  needs_scope "comments" "$ELISE_READ_TOKEN" comments "$zero"
  needs_scope "comment" "$ELISE_READ_TOKEN" comment "$zero" --message "live-check"
  needs_scope "comment edit" "$ELISE_READ_TOKEN" comment edit "$uuid" --message "live-check"
  needs_scope "comment delete" "$ELISE_READ_TOKEN" comment delete "$uuid" --yes
  needs_scope "signals" "$ELISE_READ_TOKEN" signals --repo "$ghost"
  needs_scope "signals dismiss" "$ELISE_READ_TOKEN" signals dismiss "$uuid"

  if [ -n "${ELISE_START_TOKEN:-}" ]; then
    needs_scope "key status with the start token" "$ELISE_START_TOKEN" key status
  else
    skip "key status with the start token is refused with needs_scope" "ELISE_START_TOKEN is not set"
  fi
}

restore_triage() {
  [ -n "$U_TRIAGE_STATUS" ] || return 0
  local status=$U_TRIAGE_STATUS note=$U_TRIAGE_NOTE
  U_TRIAGE_STATUS=""
  if [ "$status" = accepted-risk ]; then
    cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status "$status" --reason "$note" --days 7 --repo "$ELISE_REPO"
  elif [ -n "$note" ]; then
    cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status "$status" --reason "$note" --repo "$ELISE_REPO"
  else
    cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status "$status" --repo "$ELISE_REPO"
  fi
  if [ "$CODE" = 0 ]; then
    printf 'CLEANUP triage put back to %s\n' "$status"
  else
    CLEAN_FAIL=$((CLEAN_FAIL + 1))
    printf 'CLEANUP FAILED: triage of %s is not %s\n' "${FP:0:8}" "$status"
  fi
}

group_triage() {
  printf '== triage\n'
  pick_finding
  if [ "$FOUND" != 1 ]; then
    skip "triage" "ELISE_REPO has no finding to triage"
    return
  fi
  cli "$ELISE_READ_TOKEN" findings --repo "$ELISE_REPO"
  expect_ok "a finding is listed with its fingerprint, title and status" 'any(.findings[]; .fingerprint == $f and (.title | type == "string") and (.status | IN("confirmed", "needs_validation")))' --arg f "$FP"

  cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status accepted-risk --days 7 --repo "$ELISE_REPO"
  expect_err "an accepted risk with no reason exits 2 with needs_reason" 2 needs_reason
  cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status accepted-risk --reason "live check" --repo "$ELISE_REPO"
  expect_err "an accepted risk with no days exits 2 with needs_days" 2 needs_days

  if [ "$WRITE" != 1 ]; then
    skip "a thin reason shows the warning and still saves" "needs --write"
    return
  fi
  case $FSTATE in
    fixed | false_positive | accepted_risk)
      U_TRIAGE_STATUS=${FSTATE//_/-}
      U_TRIAGE_NOTE=$FNOTE
      if [ "$FSTATE" = accepted_risk ] && [ -z "$FNOTE" ]; then
        skip "a thin reason shows the warning and still saves" "the finding is an accepted risk with no note to put back"
        U_TRIAGE_STATUS=""
        return
      fi
      ;;
    *)
      if [ "$LEAVE_TRIAGED" != 1 ]; then
        skip "a thin reason shows the warning and still saves" "the finding is open and the CLI cannot reopen it (pick a decided finding, or pass --leave-triaged)"
        return
      fi
      printf 'NOTE the finding %s stays an accepted risk: the CLI has no reopen\n' "${FP:0:8}"
      ;;
  esac

  cli "$ELISE_ADMIN_TOKEN" triage "$FP" --status accepted-risk --reason "ok" --days 7 --repo "$ELISE_REPO"
  expect_ok "a thin reason is saved as an accepted risk until a date" '(.triage.status == "accepted_risk") and (.finding.fingerprint == $f) and (.triage.acceptedUntil | type == "string")' --arg f "$FP"
  if jqt '.warning.code == "weak_reason"'; then
    case $ERR in
      *"too thin"*) pass "the weak-reason warning is shown on standard error and in the JSON" ;;
      *) fail "the weak-reason warning is shown on standard error and in the JSON" ;;
    esac
  else
    skip "the weak-reason warning is shown" "Elise judged the reason fine (Signals off, or no model verdict)"
  fi
  cli "$ELISE_READ_TOKEN" findings --repo "$ELISE_REPO"
  expect_ok "findings shows the saved decision" 'any(.findings[]; .fingerprint == $f and .triage.status == "accepted_risk")' --arg f "$FP"
  restore_triage
  if [ "$FSTATE" != open ]; then
    cli "$ELISE_READ_TOKEN" findings --repo "$ELISE_REPO"
    expect_ok "the original decision is back" 'any(.findings[]; .fingerprint == $f and .triage.status == $s)' --arg f "$FP" --arg s "$FSTATE"
  fi
}

undo_comment() {
  [ -n "$U_COMMENT" ] || return 0
  local id=$U_COMMENT
  U_COMMENT=""
  cli "$ELISE_ADMIN_TOKEN" comment delete "$id" --yes
  if [ "$CODE" = 0 ]; then
    printf 'CLEANUP comment deleted\n'
  else
    CLEAN_FAIL=$((CLEAN_FAIL + 1))
    printf 'CLEANUP FAILED: comment %s is not deleted\n' "$id"
  fi
}

group_comments() {
  printf '== comments\n'
  pick_finding
  if [ "$FOUND" != 1 ]; then
    skip "comments" "ELISE_REPO has no finding to comment on"
  else
    local stamp
    stamp="live-check $(date +%s)"
    cli "$ELISE_ADMIN_TOKEN" comment "$FP" --message "$stamp" --repo "$ELISE_REPO"
    expect_ok "comment adds a comment" '(.comment.id | type == "string") and .comment.body == $b and .comment.deletedAt == null' --arg b "$stamp"
    local id
    id=$(jqr '.comment.id // empty')
    if [ -z "$id" ]; then
      skip "comment edit, delete and read back" "no comment ID came back"
    else
      U_COMMENT=$id
      cli "$ELISE_ADMIN_TOKEN" comments "$FP" --repo "$ELISE_REPO"
      expect_ok "comments reads the new comment back" 'any(.events[]; .kind == "comment" and .id == $i and .body == $b)' --arg i "$id" --arg b "$stamp"

      cli "$ELISE_ADMIN_TOKEN" comment edit "$id" --message "$stamp edited"
      expect_ok "comment edit changes the text and sets editedAt" '.comment.id == $i and .comment.body == $b and .comment.editedAt != null' --arg i "$id" --arg b "$stamp edited"
      cli "$ELISE_ADMIN_TOKEN" comments "$FP" --repo "$ELISE_REPO"
      expect_ok "comments reads the edit back" 'any(.events[]; .kind == "comment" and .id == $i and .body == $b)' --arg i "$id" --arg b "$stamp edited"

      cli "$ELISE_ADMIN_TOKEN" comment delete "$id" --yes
      expect_ok "comment delete deletes it" '.deleted == true and .comment.id == $i and .comment.deletedAt != null' --arg i "$id"
      [ "$CODE" = 0 ] && U_COMMENT=""
      cli "$ELISE_ADMIN_TOKEN" comments "$FP" --repo "$ELISE_REPO"
      expect_ok "comments shows the comment as deleted" 'any(.events[]; .kind == "comment" and .id == $i and .body == null and .deletedAt != null)' --arg i "$id"
    fi
  fi

  cli "$ELISE_ADMIN_TOKEN" signals --repo "$ELISE_REPO"
  local sid
  sid=$(jqr '.signals[0].id // empty')
  if [ -z "$sid" ]; then
    skip "signals dismiss" "ELISE_REPO has no Signal"
  elif [ "$WRITE" != 1 ]; then
    skip "signals dismiss" "needs --write: a dismissed Signal cannot be brought back"
  else
    cli "$ELISE_ADMIN_TOKEN" signals dismiss "$sid"
    expect_ok "signals dismiss clears the Signal" '.dismissed == true and .signalId == $s' --arg s "$sid"
    cli "$ELISE_ADMIN_TOKEN" signals --repo "$ELISE_REPO"
    expect_ok "signals no longer lists it" 'all(.signals[]; .id != $s)' --arg s "$sid"
  fi
}

undo_manage() {
  local ref=$ELISE_REPO
  if [ "$U_REPO_REMOVED" = 1 ]; then
    U_REPO_REMOVED=0
    cli "$ELISE_ADMIN_TOKEN" repos restore "$ref"
    if [ "$CODE" = 0 ]; then
      printf 'CLEANUP repo restored\n'
    else
      CLEAN_FAIL=$((CLEAN_FAIL + 1))
      printf 'CLEANUP FAILED: the repo is still removed\n'
    fi
  fi
  if [ "$U_MOVED" = 1 ]; then
    U_MOVED=0
    if [ -n "$U_ORIG_PROJECT" ]; then
      cli "$ELISE_ADMIN_TOKEN" repos move "$ref" "$U_ORIG_PROJECT"
    else
      cli "$ELISE_ADMIN_TOKEN" repos move "$ref" --none
    fi
    if [ "$CODE" = 0 ]; then
      printf 'CLEANUP repo moved back\n'
    else
      CLEAN_FAIL=$((CLEAN_FAIL + 1))
      printf 'CLEANUP FAILED: the repo is not back in its Project\n'
    fi
  fi
  if [ -n "$U_PROJECT_ID" ]; then
    local id=$U_PROJECT_ID
    U_PROJECT_ID=""
    cli "$ELISE_ADMIN_TOKEN" projects delete "$id" --yes
    if [ "$CODE" = 0 ]; then
      printf 'CLEANUP Project deleted\n'
    else
      CLEAN_FAIL=$((CLEAN_FAIL + 1))
      printf 'CLEANUP FAILED: Project %s is not deleted\n' "$id"
    fi
  fi
}

group_manage() {
  printf '== manage\n'
  if [ "$WRITE" != 1 ]; then
    skip "manage" "needs --write: it changes the Account (undone afterwards)"
    return
  fi
  local name="live-check-$$-$(date +%s)"

  cli "$ELISE_ADMIN_TOKEN" repo "$ELISE_REPO"
  if [ "$CODE" != 0 ] || ! jqt '.ok == true'; then
    fail "manage: ELISE_REPO is readable before the changes"
    return
  fi
  U_ORIG_PROJECT=$(jqr '.repo.project.name // .repo.project // empty | if type == "string" then . else empty end')
  local default_branch branch
  default_branch=$(jqr '.repo.defaultBranch // empty')
  branch=${ELISE_BRANCH:-$default_branch}

  cli "$ELISE_ADMIN_TOKEN" projects create "$name"
  expect_ok "projects create makes a Project" '.created == true and .project.name == $n' --arg n "$name"
  U_PROJECT_ID=$(jqr '.project.id // empty')
  if [ -z "$U_PROJECT_ID" ]; then
    skip "manage: the rest" "no Project ID came back"
    return
  fi
  local pid=$U_PROJECT_ID

  cli "$ELISE_ADMIN_TOKEN" projects rename "$pid" "$name-renamed"
  expect_ok "projects rename renames it" '.renamed == true and .previousName == $o and .project.name == $n' --arg o "$name" --arg n "$name-renamed"
  cli "$ELISE_ADMIN_TOKEN" projects list
  expect_ok "projects list shows the new name" 'any(.projects[]; .id == $p and .name == $n)' --arg p "$pid" --arg n "$name-renamed"

  U_MOVED=1
  cli "$ELISE_ADMIN_TOKEN" repos move "$ELISE_REPO" "$pid"
  expect_ok "repos move puts the repo into the Project" '.project.id == $p' --arg p "$pid"
  cli "$ELISE_ADMIN_TOKEN" repos
  expect_ok "repos shows the repo in the Project" 'any(.repos[]; .project == $n)' --arg n "$name-renamed"
  if [ -n "$U_ORIG_PROJECT" ]; then
    cli "$ELISE_ADMIN_TOKEN" repos move "$ELISE_REPO" "$U_ORIG_PROJECT"
    expect_ok "repos move puts the repo back in its own Project" '.project.name == $n' --arg n "$U_ORIG_PROJECT"
  else
    cli "$ELISE_ADMIN_TOKEN" repos move "$ELISE_REPO" --none
    expect_ok "repos move --none takes the repo out of the Project" '.project == null'
  fi
  [ "$CODE" = 0 ] && U_MOVED=0

  cli "$ELISE_ADMIN_TOKEN" projects delete "$pid" --yes
  expect_ok "projects delete deletes the Project" '.deleted == true and .project.id == $p' --arg p "$pid"
  [ "$CODE" = 0 ] && U_PROJECT_ID=""
  cli "$ELISE_ADMIN_TOKEN" projects list
  expect_ok "projects list no longer shows it" 'all(.projects[]; .id != $p)' --arg p "$pid"

  U_REPO_REMOVED=1
  cli "$ELISE_ADMIN_TOKEN" repos remove "$ELISE_REPO" --yes
  expect_ok "repos remove removes the repo" '.removed == true'
  cli "$ELISE_ADMIN_TOKEN" repos
  if [ "$CODE" = 0 ] && ! repo_listed; then pass "repos no longer lists the repo"; else fail "repos no longer lists the repo"; fi
  cli "$ELISE_ADMIN_TOKEN" repos restore "$ELISE_REPO"
  expect_ok "repos restore brings it back" '.restored == true'
  [ "$CODE" = 0 ] && U_REPO_REMOVED=0
  cli "$ELISE_ADMIN_TOKEN" repos
  if [ "$CODE" = 0 ] && repo_listed; then pass "repos lists the repo again"; else fail "repos lists the repo again"; fi

  if [ -z "$branch" ]; then
    skip "branches add" "no branch to add (set ELISE_BRANCH)"
  else
    cli "$ELISE_ADMIN_TOKEN" branches add "$ELISE_REPO" "$branch"
    expect_ok "branches add tracks the branch" '.branch == $b and (.branches | index($b) != null)' --arg b "$branch"
  fi
}

undo_budget() {
  [ -n "$U_BUDGET" ] || return 0
  local b=$U_BUDGET
  U_BUDGET=""
  cli "$ELISE_ADMIN_TOKEN" usage budget set "$b"
  if [ "$CODE" = 0 ] && jqt '.usage.budgetUsd == ($b | tonumber)' --arg b "$b"; then
    printf 'CLEANUP budget put back to %s\n' "$b"
  else
    CLEAN_FAIL=$((CLEAN_FAIL + 1))
    printf 'CLEANUP FAILED: the budget is not %s\n' "$b"
  fi
}

group_budget() {
  printf '== budget\n'
  if [ "$WRITE" != 1 ]; then
    skip "budget" "needs --write: it changes the monthly budget (put back afterwards)"
    return
  fi
  cli "$ELISE_ADMIN_TOKEN" usage
  expect_ok "usage reads the current budget" '.usage.budgetUsd | type == "number"'
  local orig allow next
  orig=$(jqr '.usage.budgetUsd // empty')
  allow=$(jqr '.usage.allowanceUsd // empty')
  if [ -z "$orig" ]; then
    skip "budget set" "no current budget came back"
    return
  fi
  next=$(jq -rn --argjson o "$orig" '(($o + 1) * 100 | round / 100) | tostring')
  if [ -n "$allow" ] && jq -en --argjson n "$next" --argjson a "$allow" '$n > $a' >/dev/null; then
    skip "budget set" "$next is above the allowance of $allow"
    return
  fi
  U_BUDGET=$orig
  cli "$ELISE_ADMIN_TOKEN" usage budget set "$next"
  if [ "$CODE" = 2 ] && jqt '.error.code == "budget_out_of_range"'; then
    U_BUDGET=""
    skip "budget set" "$next is out of range for this Account"
    return
  fi
  expect_ok "usage budget set changes the budget by one dollar" '(.usage.budgetUsd == ($n | tonumber)) and (.previousBudgetUsd == ($o | tonumber))' --arg n "$next" --arg o "$orig"
  cli "$ELISE_ADMIN_TOKEN" usage budget set "$orig"
  expect_ok "usage budget set puts the original back" '(.usage.budgetUsd == ($o | tonumber)) and (.previousBudgetUsd == ($n | tonumber))' --arg o "$orig" --arg n "$next"
  [ "$CODE" = 0 ] && U_BUDGET=""
  cli "$ELISE_ADMIN_TOKEN" usage
  expect_ok "usage shows the original budget" '.usage.budgetUsd == ($o | tonumber)' --arg o "$orig"
}

group_key() {
  printf '== key\n'
  if [ "$WITH_KEY" != 1 ]; then
    skip "key" "needs --with-key and ELISE_ANTHROPIC_KEY"
    return
  fi
  if [ -z "${ELISE_ANTHROPIC_KEY:-}" ]; then
    skip "key" "ELISE_ANTHROPIC_KEY is not set"
    return
  fi
  cli "$ELISE_ADMIN_TOKEN" key status
  if [ "$CODE" = 0 ] && jqt '.key.source == "account"' && [ "$FORCE_KEY" != 1 ]; then
    skip "key" "the Account has its own key and key remove would delete it (pass --force-key)"
    return
  fi
  local key=$ELISE_ANTHROPIC_KEY last
  last=${key: -4}
  cli_in "$ELISE_ADMIN_TOKEN" "$key" key set
  expect_ok "key set from standard input saves the key" '.saved == true and .key.source == "account" and .key.lastFour == $l and (.key | keys | sort) == ["lastFour", "source", "updatedAt"]' --arg l "$last"
  cli "$ELISE_ADMIN_TOKEN" key status
  expect_ok "key status shows the account key by its last four" '.key.source == "account" and .key.lastFour == $l' --arg l "$last"
  cli "$ELISE_ADMIN_TOKEN" key remove --yes
  expect_ok "key remove goes back to the platform key" '.removed == true and .key.source == "platform"'
  cli "$ELISE_ADMIN_TOKEN" key status
  expect_ok "key status shows the platform key again" '.key.source == "platform" and .key.lastFour == null'
}

group_scan() {
  printf '== scan\n'
  if [ "$WITH_SCAN" != 1 ]; then
    skip "scan" "needs --with-scan --yes: it spends real money"
    return
  fi
  cli "$ELISE_ADMIN_TOKEN" scan "$ELISE_REPO" --profile quick --wait --fail-on critical --yes
  local code=$CODE
  if [ "$code" != 0 ] && [ "$code" != 10 ]; then
    fail "scan --wait --fail-on critical exits 0 or 10"
    return
  fi
  pass "scan --wait --fail-on critical exits 0 or 10"
  expect "the Scan succeeded and reports failOn" "$code" '.scan.status == "succeeded" and (.scan.id | type == "string") and .scan.failOn.severity == "critical" and (.scan.failOn.matching | type == "number")'
  local id matching
  id=$(jqr '.scan.id // empty')
  matching=$(jqr '.scan.failOn.matching // empty')
  if [ "$code" = 10 ]; then
    expect "exit 10 matches a finding at critical" 10 '.ok == false and .error.code == "findings_at_or_above" and .scan.failOn.matching > 0'
  else
    expect "exit 0 matches no finding at critical" 0 '.ok == true and .scan.failOn.matching == 0'
  fi
  if [ -z "$id" ]; then
    skip "findings agree with the exit code" "no Scan ID came back"
    return
  fi
  cli "$ELISE_READ_TOKEN" findings --scan "$id" --severity critical
  expect_ok "findings agrees with the number that matched" '[.findings[] | select(.status != "rejected")] | length == ($m | tonumber)' --arg m "${matching:-0}"
}

validate_groups() {
  local g ok
  for g in ${ONLY//,/ }; do
    ok=0
    for k in $GROUPS_ALL; do [ "$k" = "$g" ] && ok=1; done
    [ "$ok" = 1 ] || die "unknown group: $g (groups: $GROUPS_ALL)"
  done
}

wanted() {
  local g=$1 x
  if [ -n "$ONLY" ]; then
    for x in ${ONLY//,/ }; do [ "$x" = "$g" ] && return 0; done
    return 1
  fi
  case $g in
    key) [ "$WITH_KEY" = 1 ] ;;
    scan) [ "$WITH_SCAN" = 1 ] ;;
    *) return 0 ;;
  esac
}

cleanup() {
  local rc=$?
  trap - EXIT
  if [ -n "$ERRF" ]; then
    undo_manage
    undo_budget
    undo_comment
    restore_triage
    rm -f "$ERRF"
  fi
  if [ "$rc" = 0 ] && [ "$CLEAN_FAIL" -gt 0 ]; then
    rc=1
  fi
  exit "$rc"
}

while [ $# -gt 0 ]; do
  case $1 in
    --only)
      [ $# -ge 2 ] || die "--only needs a group"
      ONLY=${ONLY:+$ONLY,}$2
      shift
      ;;
    --write) WRITE=1 ;;
    --with-key) WITH_KEY=1 ;;
    --force-key) FORCE_KEY=1 ;;
    --with-scan) WITH_SCAN=1 ;;
    --yes) YES=1 ;;
    --leave-triaged) LEAVE_TRIAGED=1 ;;
    --help | -h)
      usage
      exit 0
      ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
  shift
done

validate_groups
[ -n "${ELISE_ADMIN_TOKEN:-}" ] || die "ELISE_ADMIN_TOKEN is required (CLI access with scope admin)"
[ -n "${ELISE_READ_TOKEN:-}" ] || die "ELISE_READ_TOKEN is required (CLI access with scope read)"
[ -n "${ELISE_REPO:-}" ] || die "ELISE_REPO is required (a throwaway repo already in the throwaway Account)"
command -v jq >/dev/null 2>&1 || die "jq is required"
command -v "$ELISE_BIN" >/dev/null 2>&1 || die "ELISE_BIN is not an executable: $ELISE_BIN"
if [ "$WITH_SCAN" = 1 ] && wanted scan && [ "$YES" != 1 ]; then
  printf 'The scan group starts a real Scan of %s at the quick profile and spends real money\n' "$ELISE_REPO" >&2
  printf 'from the Account budget and the Claude plan of its Runner. Add --yes to run it.\n' >&2
  exit 2
fi

SECRETS=("$ELISE_ADMIN_TOKEN" "$ELISE_READ_TOKEN" "${ELISE_START_TOKEN:-}" "${ELISE_ANTHROPIC_KEY:-}")
ERRF=$(mktemp) || die "cannot make a temporary file"
trap cleanup EXIT
trap 'exit 130' INT TERM
resolve_repo_id

for g in $GROUPS_ALL; do
  if wanted "$g"; then
    case $g in
      read) group_read ;;
      scopes) group_scopes ;;
      triage) group_triage ;;
      comments) group_comments ;;
      manage) group_manage ;;
      budget) group_budget ;;
      key) group_key ;;
      scan) group_scan ;;
    esac
  elif [ -z "$ONLY" ]; then
    printf '== %s\n' "$g"
    skip "$g" "pass --with-$g"
  fi
done

printf '\n%s passed, %s failed, %s skipped\n' "$PASSES" "$FAILS" "$SKIPS"
if [ "$FAILS" -gt 0 ]; then
  exit 1
fi
exit 0
