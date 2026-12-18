#!/usr/bin/env bash
# Stage changed lead sheets under sheets/, regenerate INDEX.md so `npm run check-index`
# stays green, commit, and push.
# The subject is "Add" for new sheets, "Update" for edited ones, or "Add/update"
# when the commit contains both. Basenames drop a trailing `.chordpro`.
set -euo pipefail

cd "$(dirname "$0")/.."

changes=$(git status --porcelain -- sheets/)

if [ -z "$changes" ]; then
  echo "No new or changed files under sheets/. Nothing to do."
  exit 0
fi

echo "$changes"

added_names=()
updated_names=()

while IFS= read -r line; do
  [ -z "$line" ] && continue
  status="${line:0:2}"
  path="${line:3}"
  # Staged renames are "old -> new".
  if [[ "$path" == *" -> "* ]]; then
    path="${path##* -> }"
  fi
  if [[ "$path" == \"*\" && "$path" == *\" ]]; then
    path="${path:1:${#path}-2}"
  fi
  base=$(basename -- "$path")
  base="${base%.chordpro}"

  x="${status:0:1}"
  if [[ "$x" == "?" || "$x" == "A" ]]; then
    added_names+=("$base")
  else
    updated_names+=("$base")
  fi
done <<< "$changes"

if [ "${#added_names[@]}" -gt 0 ]; then
  mapfile -t added_names < <(printf '%s\n' "${added_names[@]}" | sort)
fi
if [ "${#updated_names[@]}" -gt 0 ]; then
  mapfile -t updated_names < <(printf '%s\n' "${updated_names[@]}" | sort)
fi

npm run generate-index

git add -- sheets/ INDEX.md

names=()
if [ "${#added_names[@]}" -gt 0 ]; then
  names+=("${added_names[@]}")
fi
if [ "${#updated_names[@]}" -gt 0 ]; then
  names+=("${updated_names[@]}")
fi
count=${#names[@]}

if [ "${#added_names[@]}" -gt 0 ] && [ "${#updated_names[@]}" -gt 0 ]; then
  verb="Add/update"
elif [ "${#added_names[@]}" -gt 0 ]; then
  verb="Add"
else
  verb="Update"
fi

if [ "$count" -eq 1 ]; then
  message="$verb lead sheet for ${names[0]}"
else
  message="$verb $count lead sheets"
  for name in "${names[@]}"; do
    message="$message
- $name"
  done
fi

git commit -m "$message"
git push
