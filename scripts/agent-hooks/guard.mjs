// Shared safety rules for agent hooks (Claude Code, Codex, Cline).
// Each check returns a reason string when the call must be denied, or null.

const ENV_FILE =
  /(?:^|[\s'"`=:/\\<>|;&(])\.env(?:\.[\w.-]+)?(?=$|[\s'"`/\\<>|;&)*])/g;

/** True when a path or token names a protected env file (.env, .env.local, .env.*). */
export function isProtectedEnvPath(filePath) {
  if (!filePath) return false;
  const base = String(filePath).split(/[/\\]/).pop() ?? "";
  if (base === ".env.example") return false;
  return base === ".env" || base.startsWith(".env.");
}

function mentionsProtectedEnv(text) {
  for (const match of String(text).matchAll(ENV_FILE)) {
    const token = match[0].replace(/^[\s'"`=:/\\<>|;&(]/, "");
    if (token !== ".env.example") return true;
  }
  return false;
}

const DB_URL =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|mssql|sqlserver|cockroachdb):\/\/[^\s'"`]+/gi;
const LOCAL_HOST =
  /@?(?:localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)(?::\d+)?(?:[/?]|$)/i;

/** True when text contains a database URL that does not point at this machine. */
export function containsRemoteDatabaseUrl(text) {
  for (const match of String(text ?? "").matchAll(DB_URL)) {
    const rest = match[0].replace(/^[^:]+:\/\//, "");
    const hostPart = rest.includes("@")
      ? rest.slice(rest.lastIndexOf("@") + 1)
      : rest;
    if (!LOCAL_HOST.test(hostPart)) return true;
  }
  return false;
}

const SHELL_RUNNERS = new Set(["-c", "-lc", "-ic", "eval"]);

/**
 * Quote-aware split of a shell string into simple commands, each a list of
 * words. Separators inside quotes (commit messages, heredoc-free strings) are
 * not treated as commands. Returns { commands, nested } where nested holds
 * strings that the shell would still execute: `bash -c "..."` arguments and
 * $(...) or backtick substitutions inside double quotes.
 */
function lex(command) {
  const commands = [];
  const nested = [];
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  let quotedWord = false;
  const text = String(command);

  const endWord = () => {
    if (inWord) {
      const prev = words[words.length - 1];
      if (quotedWord && prev && SHELL_RUNNERS.has(prev)) nested.push(word);
      words.push(word);
    }
    word = "";
    inWord = false;
    quotedWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (quote === '"' && ch === "\\" && i + 1 < text.length) {
        word += text[++i];
      } else {
        if (
          quote === '"' &&
          (ch === "`" || (ch === "$" && text[i + 1] === "("))
        ) {
          const close =
            ch === "`" ? text.indexOf("`", i + 1) : text.indexOf(")", i + 2);
          if (close !== -1)
            nested.push(text.slice(ch === "`" ? i + 1 : i + 2, close));
        }
        word += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
      quotedWord = true;
    } else if (ch === "\\" && i + 1 < text.length) {
      word += text[++i];
      inWord = true;
    } else if (/\s/.test(ch) && ch !== "\n") {
      endWord();
    } else if (
      ch === "\n" ||
      ch === ";" ||
      ch === "|" ||
      ch === "&" ||
      ch === "(" ||
      ch === ")" ||
      ch === "`"
    ) {
      endCommand();
    } else if (ch === "$" && text[i + 1] === "(") {
      endCommand();
      i += 1;
    } else {
      word += ch;
      inWord = true;
    }
  }
  endCommand();
  return { commands, nested };
}

function isForcePush(words) {
  const gitAt = words.findIndex((w) => w === "git" || w.endsWith("/git"));
  if (gitAt === -1) return false;
  const pushAt = words.indexOf("push", gitAt + 1);
  if (pushAt === -1) return false;
  return words
    .slice(pushAt + 1)
    .some(
      (w) =>
        w === "-f" ||
        w.startsWith("--force") ||
        (/^-[a-zA-Z]+$/.test(w) && w.includes("f")) ||
        (w.startsWith("+") && w.length > 1),
    );
}

/** git push --no-verify, or pointing core.hooksPath anywhere but .githooks. */
function skipsGitHooks(words) {
  const gitAt = words.findIndex((w) => w === "git" || w.endsWith("/git"));
  if (gitAt === -1) return false;
  const rest = words.slice(gitAt + 1);
  if (rest.includes("push") && rest.includes("--no-verify")) return true;
  return rest.some((w, i) => {
    if (/^core\.hookspath=/i.test(w)) return w.split("=")[1] !== ".githooks";
    if (/^core\.hookspath$/i.test(w) && rest.includes("config")) {
      const value = rest[i + 1];
      if (rest.some((x) => x.startsWith("--unset"))) return true;
      return value !== undefined && value !== ".githooks";
    }
    return false;
  });
}

function isRecursiveForceRm(words) {
  const rmAt = words.findIndex((w) => w === "rm" || w.endsWith("/rm"));
  if (rmAt === -1) return false;
  let recursive = false;
  let force = false;
  for (const w of words.slice(rmAt + 1)) {
    if (w === "--") break;
    if (w === "--recursive") recursive = true;
    else if (w === "--force") force = true;
    else if (/^-[a-zA-Z]+$/.test(w)) {
      if (/[rR]/.test(w)) recursive = true;
      if (w.includes("f")) force = true;
    }
  }
  return recursive && force;
}

/** Reason to deny a shell command, or null. */
export function checkCommand(command) {
  if (!command) return null;
  if (mentionsProtectedEnv(command)) {
    return "Blocked: this command touches a .env file. Only .env.example may be read or written by agents. Ask a human to edit .env.local.";
  }
  if (containsRemoteDatabaseUrl(command)) {
    return "Blocked: this command contains a non-local database URL. MediaLingo has no database; never use production database URLs.";
  }
  return checkShell(command, 0);
}

function checkShell(command, depth) {
  const { commands, nested } = lex(command);
  for (const words of commands) {
    if (isForcePush(words)) {
      return "Blocked: force-push (--force, --force-with-lease, -f, +refspec) is not allowed. Push normally or ask a human.";
    }
    if (skipsGitHooks(words)) {
      return "Blocked: agents must not skip git hooks (--no-verify or a different core.hooksPath). Push a branch and open a PR.";
    }
    if (isRecursiveForceRm(words)) {
      return "Blocked: rm -rf is not allowed. Delete specific files, or ask a human.";
    }
  }
  if (depth < 3) {
    for (const inner of nested) {
      const reason = checkShell(inner, depth + 1);
      if (reason) return reason;
    }
  }
  return null;
}

/** Reason to deny reading or writing a file path, or null. */
export function checkPath(filePath) {
  if (isProtectedEnvPath(filePath)) {
    return `Blocked: ${filePath} is a protected env file. Agents may only use .env.example.`;
  }
  return null;
}

/** Reason to deny writing this content, or null. */
export function checkContent(content) {
  if (containsRemoteDatabaseUrl(content)) {
    return "Blocked: the new content contains a non-local database URL. MediaLingo has no database; never write production database URLs.";
  }
  return null;
}

/** Paths named in a Codex apply_patch body. */
export function patchPaths(patch) {
  return [
    ...String(patch ?? "").matchAll(
      /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm,
    ),
  ].map((m) => m[1].trim());
}

/**
 * Check a tool call from any agent. `input` is the tool's argument object.
 * Covers Claude Code (Bash, Read, Write, Edit, MultiEdit, Grep, Glob, NotebookEdit),
 * Codex (Bash/shell, apply_patch) and Cline (execute_command, read_file,
 * write_to_file, replace_in_file, search_files, list_files).
 */
export function checkToolCall(toolName, input = {}) {
  const command = input.command ?? input.cmd;
  const commandText = Array.isArray(command) ? command.join(" ") : command;
  const commandReason = checkCommand(commandText);
  if (commandReason) return commandReason;

  const paths = [
    input.file_path,
    input.path,
    input.notebook_path,
    input.filePath,
    ...patchPaths(
      input.patch ??
        input.input ??
        (toolName === "apply_patch" ? commandText : ""),
    ),
  ].filter(Boolean);
  for (const p of paths) {
    const reason = checkPath(p);
    if (reason) return reason;
  }
  for (const g of [input.glob, input.file_pattern, input.filePattern].filter(
    Boolean,
  )) {
    if (mentionsProtectedEnv(` ${g}`)) return checkPath(".env");
  }

  const contents = [
    input.content,
    input.new_string,
    input.diff,
    input.patch,
    ...(Array.isArray(input.edits)
      ? input.edits.map((e) => e?.new_string)
      : []),
  ].filter(Boolean);
  for (const c of contents) {
    const reason = checkContent(c);
    if (reason) return reason;
  }
  return null;
}
