#!/usr/bin/env bash
# Claude Code "PostToolUse" hook (Edit | Write | MultiEdit): formats the file just edited with the project's Prettier,
# so formatting never drifts and `format:check` in make check never has to reformat hundreds of files at once.
# Silent and harmless when Prettier is not installed yet (before /scaffold), the file is ignored by .prettierignore,
# or Prettier cannot parse the file type. Never blocks the edit.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
input="$(cat)"
file="$(printf '%s' "$input" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const j=JSON.parse(d);process.stdout.write((j.tool_input&&(j.tool_input.file_path||j.tool_input.path))||"")}catch{}})' 2>/dev/null)"
[ -n "$file" ] && [ -f "$file" ] || exit 0
case "$file" in "$PWD"/*) file="${file#"$PWD"/}" ;; /*) exit 0 ;; esac
# web/ may have its own Prettier install; otherwise the root one formats it.
bin=""
case "$file" in web/*) [ -x web/node_modules/.bin/prettier ] && bin=web/node_modules/.bin/prettier ;; esac
[ -n "$bin" ] || { [ -x node_modules/.bin/prettier ] && bin=node_modules/.bin/prettier; }
[ -n "$bin" ] || exit 0
"$bin" --write --ignore-unknown --log-level warn "$file" >/dev/null 2>&1 || true
exit 0
