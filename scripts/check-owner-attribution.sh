#!/usr/bin/env bash
set -euo pipefail

EXPECTED_NAME="${EXPECTED_GIT_NAME:-}"
EXPECTED_EMAIL="${EXPECTED_GIT_EMAIL:-}"
ALLOW_GITHUB_WEB_COMMITTER="${ALLOW_GITHUB_WEB_COMMITTER:-0}"
BANNED_REGEX='(?i)(generated with|\bclaude\b|\bgpt\b|\bcopilot\b|\bgemini\b|\bai\b)'

# Who may be credited (decided 2026-11-29): people, always; an assistant or a
# bot, never. A contributor's commits stay theirs and a person may be named as
# a co-author. A commit authored or co-authored by an assistant, an agent or a
# bot is refused, whoever pushed it. Dependabot keeps its existing exception.
#
# The patterns are matched against "Name <email>". They name tools and vendors,
# never a word a person might be called: "ai" is not here because of every
# address that ends in .ai, and neither are Jules, Devin or Claude as words,
# because people have those names. A bare "Claude" or "Claude Code" as the whole
# name is the tool; "Claude Dupont" is a person.
AGENT_IDENTITY_REGEX='(?i)(\[bot\]|\bbot@|anthropic|openai|chatgpt|\bgpt\b|\bcopilot\b|\bgemini\b|\bcodex\b|cursor ?agent|\baider\b|swe-agent|codeium|windsurf|\breplit\b|\bagent\b|\bassistant\b)'
AGENT_IDENTITY_ERE='(\[bot\]|(^|[^[:alnum:]])bot@|anthropic|openai|chatgpt|cursor ?agent|swe-agent|codeium|windsurf)'
AGENT_IDENTITY_WORDS='(gpt|copilot|gemini|codex|aider|replit|agent|assistant)'

die() {
  echo "ERROR: $*" >&2
  exit 1
}

if [[ -z "$EXPECTED_NAME" ]]; then
  EXPECTED_NAME="$(git config --get user.name || true)"
fi

if [[ -z "$EXPECTED_NAME" ]]; then
  EXPECTED_NAME="jtalk22"
fi

if [[ -z "$EXPECTED_EMAIL" ]]; then
  EXPECTED_EMAIL="$(git config --get user.email || true)"
fi

# Fork PRs from GitHub Actions do NOT receive repo variables (vars.OWNER_GIT_EMAIL is
# withheld on forks), so EXPECTED_GIT_EMAIL arrives empty on the external-contributor path.
# That is expected, not a misconfiguration. On a fork PR we still enforce owner NAME (plus a
# non-empty, non-agent address) on owner-authored and owner-committed commits, and full owner
# email equality runs on every non-fork event and on merge to main. A missing email on any
# other event (e.g. a same-repo push) still fails closed.
EXPECTED_EMAIL_UNSET=0
if [[ -z "${EXPECTED_EMAIL//[[:space:]]/}" ]]; then
  EXPECTED_EMAIL=""
  if [[ "${IS_FORK_PR:-}" == "true" || "${IS_FORK_PR:-}" == "1" ]]; then
    echo "NOTE: owner git email not provided -- expected for external fork PRs (repo variables are withheld on forks)." >&2
    echo "      Full owner email verification runs on merge; your commits stay yours and no contributor action is needed. See CONTRIBUTING.md." >&2
    EXPECTED_EMAIL_UNSET=1
  else
    die "Missing EXPECTED_GIT_EMAIL or repo-local git user.email"
  fi
fi

contains_banned_markers() {
  local text="$1"
  if command -v rg >/dev/null 2>&1; then
    rg -Niq "$BANNED_REGEX" <<<"$text"
  else
    grep -Eiq 'Generated with' <<<"$text" \
      || grep -Eiq '\b(Claude|GPT|Copilot|Gemini|AI)\b' <<<"$text"
  fi
}

# True when "Name <email>" reads as an assistant, an agent or a bot.
is_agent_identity() {
  local identity="$1"
  local name="${identity%% <*}"
  local lowered
  lowered="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')"
  if [[ "$lowered" == "claude" || "$lowered" == "claude code" ]]; then
    return 0
  fi
  if command -v rg >/dev/null 2>&1; then
    rg -Niq "$AGENT_IDENTITY_REGEX" <<<"$identity"
  else
    grep -Eiq "$AGENT_IDENTITY_ERE" <<<"$identity" \
      || grep -Eiqw "$AGENT_IDENTITY_WORDS" <<<"$identity"
  fi
}

# True when a name matches EXPECTED_NAME (ignoring case and outer whitespace),
# so an owner-named commit with an unexpected address or casing cannot slip
# through the external-contributor path.
is_owner_name() {
  local trimmed lowered expected_lowered
  trimmed="$(printf '%s' "$1" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  lowered="$(printf '%s' "$trimmed" | tr '[:upper:]' '[:lower:]')"
  expected_lowered="$(printf '%s' "$EXPECTED_NAME" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' | tr '[:upper:]' '[:lower:]')"
  [[ -n "$expected_lowered" && "$lowered" == "$expected_lowered" ]]
}

# A person other than the owner. Their name and email must both be present and
# must not read as a tool.
is_allowed_contributor_author() {
  local name="$1"
  local email="$2"
  [[ -n "${name//[[:space:]]/}" && -n "${email//[[:space:]]/}" ]] || return 1
  if is_owner_name "$name"; then
    return 1
  fi
  if is_agent_identity "$name <$email>"; then
    return 1
  fi
  return 0
}

# A trailer is a line that names someone: Co-authored-by, Signed-off-by and the
# like. Trailers are judged by who they name, not by the words in them, so they
# are left out of the marker scan (a person's address may end in .ai) and each
# one is checked here instead. Every trailer must name a person, or Dependabot.
TRAILER_ERE='^[[:space:]]*(co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by|helped-by|suggested-by|reported-by):'

without_trailers() {
  grep -Eiv "$TRAILER_ERE" <<<"$1" || true
}

# Prints the trailers that name an assistant, an agent or a bot; returns 0 when
# there is at least one.
agent_trailer_lines() {
  local body="$1"
  local found=1
  local line identity
  while IFS= read -r line; do
    identity="${line#*:}"
    identity="${identity# }"
    # Dependabot signs its commits off under either of these two addresses.
    if [[ "$identity" =~ ^dependabot(-preview)?\[bot\]\ \<([0-9]+\+dependabot(-preview)?\[bot\]@users\.noreply\.github\.com|support@github\.com)\>$ ]]; then
      continue
    fi
    if is_agent_identity "$identity"; then
      printf '%s\n' "$line"
      found=0
    fi
  done < <(grep -Ei "$TRAILER_ERE" <<<"$body" || true)
  return $found
}

is_allowed_owner_author() {
  local name="$1"
  local email="$2"

  if [[ "$name" != "$EXPECTED_NAME" ]]; then
    return 1
  fi

  if [[ "${EXPECTED_EMAIL_UNSET:-0}" == "1" ]]; then
    # Fork PR with no owner email available: name matched; accept a non-empty,
    # non-agent address. Full email equality still runs on non-fork events and merge.
    [[ -n "${email//[[:space:]]/}" ]] || return 1
    if is_agent_identity "$name <$email>"; then
      return 1
    fi
    return 0
  fi

  if [[ "$email" == "$EXPECTED_EMAIL" ]]; then
    return 0
  fi

  if [[ "$ALLOW_GITHUB_WEB_COMMITTER" == "1" ]]; then
    if [[ "$email" == "${EXPECTED_NAME}@users.noreply.github.com" || "$email" =~ ^[0-9]+\+${EXPECTED_NAME}@users\.noreply\.github\.com$ ]]; then
      return 0
    fi
  fi

  return 1
}

is_allowed_bot_author() {
  local name="$1"
  local email="$2"

  if [[ "$ALLOW_GITHUB_WEB_COMMITTER" != "1" ]]; then
    return 1
  fi

  case "$name" in
    "dependabot[bot]"|"dependabot-preview[bot]") ;;
    *) return 1 ;;
  esac

  if [[ "$email" =~ ^[0-9]+\+dependabot(-preview)?\[bot\]@users\.noreply\.github\.com$ ]]; then
    return 0
  fi

  return 1
}

is_allowed_owner_committer() {
  local committer_name="$1"
  local committer_email="$2"
  local author_name="$3"
  local author_email="$4"

  if [[ "${EXPECTED_EMAIL_UNSET:-0}" != "1" && "$committer_name" == "$EXPECTED_NAME" && "$committer_email" == "$EXPECTED_EMAIL" ]]; then
    if is_allowed_owner_author "$author_name" "$author_email" || is_allowed_bot_author "$author_name" "$author_email"; then
      return 0
    fi
  fi

  if [[ "${EXPECTED_EMAIL_UNSET:-0}" == "1" ]]; then
    if [[ "$committer_name" == "$EXPECTED_NAME" && -n "${committer_email//[[:space:]]/}" ]] \
      && ! is_agent_identity "$committer_name <$committer_email>" \
      && { is_allowed_owner_author "$author_name" "$author_email" || is_allowed_bot_author "$author_name" "$author_email"; }; then
      return 0
    fi
  fi

  if [[ "$ALLOW_GITHUB_WEB_COMMITTER" == "1" ]]; then
    if [[ "$committer_name" == "$EXPECTED_NAME" ]]; then
      if [[ "$committer_email" == "${EXPECTED_NAME}@users.noreply.github.com" || "$committer_email" =~ ^[0-9]+\+${EXPECTED_NAME}@users\.noreply\.github\.com$ ]]; then
        if is_allowed_owner_author "$author_name" "$author_email" || is_allowed_bot_author "$author_name" "$author_email"; then
          return 0
        fi
      fi
    fi

    if [[ "$committer_name" == "GitHub" && "$committer_email" == "noreply@github.com" ]]; then
      if is_allowed_owner_author "$author_name" "$author_email"; then
        return 0
      fi
      if is_allowed_bot_author "$author_name" "$author_email"; then
        return 0
      fi
      # A squash merge of a contributor's pull request: GitHub commits, the
      # contributor is the author. Only someone who may merge can cause this.
      if is_allowed_contributor_author "$author_name" "$author_email"; then
        return 0
      fi
    fi
  fi

  return 1
}

# The owner committing a person's work, as a rebase or a cherry-pick does.
is_owner_committing_for_contributor() {
  local committer_name="$1"
  local committer_email="$2"
  [[ "$committer_name" == "$EXPECTED_NAME" ]] || return 1
  if [[ "${EXPECTED_EMAIL_UNSET:-0}" == "1" ]]; then
    [[ -n "${committer_email//[[:space:]]/}" ]] || return 1
    if is_agent_identity "$committer_name <$committer_email>"; then
      return 1
    fi
    return 0
  fi
  [[ "$committer_email" == "$EXPECTED_EMAIL" ]] && return 0
  if [[ "$ALLOW_GITHUB_WEB_COMMITTER" == "1" ]]; then
    if [[ "$committer_email" == "${EXPECTED_NAME}@users.noreply.github.com" || "$committer_email" =~ ^[0-9]+\+${EXPECTED_NAME}@users\.noreply\.github\.com$ ]]; then
      return 0
    fi
  fi
  return 1
}

IS_FORK="0"
if [[ "${IS_FORK_PR:-}" == "true" || "${IS_FORK_PR:-}" == "1" ]]; then
  IS_FORK="1"
fi

if [[ "${SKIP_LOCAL_CONFIG_CHECK:-0}" != "1" ]]; then
  local_name="$(git config --get user.name || true)"
  local_email="$(git config --get user.email || true)"

  [[ -n "$local_name" ]] || die "Missing repo-local git user.name"
  [[ -n "$local_email" ]] || die "Missing repo-local git user.email"

  [[ "$local_name" == "$EXPECTED_NAME" ]] \
    || die "Repo-local user.name is '$local_name' (expected '$EXPECTED_NAME')"
  [[ "$local_email" == "$EXPECTED_EMAIL" ]] \
    || die "Repo-local user.email is '$local_email' (expected '$EXPECTED_EMAIL')"
fi

default_range="HEAD"
if git rev-parse --verify origin/main >/dev/null 2>&1; then
  default_range="origin/main..HEAD"
fi

range="${1:-${GIT_CHECK_RANGE:-$default_range}}"

git rev-list --count "$range" >/dev/null 2>&1 || die "Invalid commit range: $range"
commit_count="$(git rev-list --count "$range")"

if [[ "$commit_count" -eq 0 ]]; then
  echo "No commits to validate in range '$range'."
  exit 0
fi

errors=0

while IFS= read -r sha; do
  author_name="$(git show -s --format=%an "$sha")"
  author_email="$(git show -s --format=%ae "$sha")"
  committer_name="$(git show -s --format=%cn "$sha")"
  committer_email="$(git show -s --format=%ce "$sha")"
  body="$(git show -s --format=%B "$sha")"

  is_bot_commit=0
  if is_allowed_bot_author "$author_name" "$author_email"; then
    is_bot_commit=1
  fi

  is_owner_commit=0
  if is_allowed_owner_author "$author_name" "$author_email"; then
    is_owner_commit=1
  fi

  # Anyone who is neither the owner nor an allowed bot is a contributor, and a
  # contributor must be a person other than the owner.
  is_contributor_commit=0
  if [[ "$is_bot_commit" -ne 1 && "$is_owner_commit" -ne 1 ]]; then
    if is_allowed_contributor_author "$author_name" "$author_email"; then
      is_contributor_commit=1
    elif is_agent_identity "$author_name <$author_email>"; then
      echo "Commit $sha has author '$author_name <$author_email>', which reads as an assistant, an agent or a bot. Those are not credited here; a person must author the commit." >&2
      errors=1
    elif [[ -z "${author_name//[[:space:]]/}" || -z "${author_email//[[:space:]]/}" ]]; then
      echo "Commit $sha has incomplete author identity '$author_name <$author_email>' (both name and email are required)." >&2
      errors=1
    elif is_owner_name "$author_name"; then
      if [[ "${EXPECTED_EMAIL_UNSET:-0}" == "1" ]]; then
        echo "Commit $sha has author '$author_name <$author_email>' (expected exact owner name '$EXPECTED_NAME')." >&2
      else
        echo "Commit $sha has author '$author_name <$author_email>' (expected '$EXPECTED_NAME <$EXPECTED_EMAIL>')." >&2
      fi
      errors=1
    else
      echo "Commit $sha has disallowed author '$author_name <$author_email>'." >&2
      errors=1
    fi
  fi

  if [[ "$is_contributor_commit" -eq 1 ]]; then
    # A contributor's commit reaches this check three ways: on their own fork
    # pull request, where they committed it; squash-merged by GitHub; or
    # rebased by the owner. Anything else is someone else's commit on a branch
    # of this repository, which only the owner may push.
    committer_ok=0
    if [[ "$IS_FORK" == "1" ]] && is_allowed_contributor_author "$committer_name" "$committer_email"; then
      committer_ok=1
    elif is_allowed_owner_committer "$committer_name" "$committer_email" "$author_name" "$author_email"; then
      committer_ok=1
    elif is_owner_committing_for_contributor "$committer_name" "$committer_email"; then
      committer_ok=1
    fi
    if [[ "$committer_ok" -ne 1 ]]; then
      echo "Commit $sha by contributor '$author_name' has committer '$committer_name <$committer_email>' (expected the contributor on a fork pull request, GitHub on a squash merge, or the owner)." >&2
      errors=1
    fi
  elif [[ "$is_owner_commit" -eq 1 || "$is_bot_commit" -eq 1 ]] && ! is_allowed_owner_committer "$committer_name" "$committer_email" "$author_name" "$author_email"; then
    if [[ "${EXPECTED_EMAIL_UNSET:-0}" == "1" ]]; then
      echo "Commit $sha has committer '$committer_name <$committer_email>' (expected '$EXPECTED_NAME')." >&2
    else
      echo "Commit $sha has committer '$committer_name <$committer_email>' (expected '$EXPECTED_NAME <$EXPECTED_EMAIL>')." >&2
    fi
    errors=1
  fi

  if [[ "$is_bot_commit" -ne 1 ]] && contains_banned_markers "$(without_trailers "$body")"; then
    echo "Commit $sha contains disallowed attribution markers in commit message." >&2
    errors=1
  fi

  if offending="$(agent_trailer_lines "$body")"; then
    echo "Commit $sha credits an assistant, an agent or a bot in a trailer:" >&2
    printf '  %s\n' "$offending" >&2
    errors=1
  fi
done < <(git rev-list "$range")

if [[ "$errors" -ne 0 ]]; then
  exit 1
fi

echo "Attribution check passed for $commit_count commit(s) in '$range'."
