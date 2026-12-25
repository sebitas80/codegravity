//! Source control, through the `git` installed on the computer.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;

struct GitOutput {
    stdout: String,
    stderr: String,
    ok: bool,
}

/// Arguments go as a list, never through a shell: paths, branch names and commit messages with
/// spaces or quotes are safe.
async fn run(args: &[&str], cwd: &Path) -> GitOutput {
    let mut command = tokio::process::Command::new("git");
    command
        .args(args)
        .current_dir(cwd)
        // There's no terminal to type a password into: fail with a message instead of hanging forever.
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    match command.output().await {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
            let mut stderr = String::from_utf8_lossy(&out.stderr).into_owned();
            if stderr.is_empty() && stdout.is_empty() && !out.status.success() {
                stderr = format!("git {}: {}", args.first().unwrap_or(&""), out.status);
            }
            GitOutput { stdout, stderr, ok: out.status.success() }
        }
        Err(err) => GitOutput { stdout: String::new(), stderr: format!("git: {err}"), ok: false },
    }
}

/// `git status` reports paths from the repository's top folder, which isn't the workspace when that is a subfolder of the repo.
async fn repo_root(path: &Path) -> PathBuf {
    let out = run(&["rev-parse", "--show-toplevel"], path).await;
    let root = out.stdout.trim();
    if out.ok && !root.is_empty() { PathBuf::from(root) } else { path.to_path_buf() }
}

/// Joined with the system's own separator, so the path equals the explorer's for the same file.
fn absolute(root: &Path, relative: &str) -> PathBuf {
    root.components().collect::<PathBuf>().join(relative.split('/').collect::<PathBuf>())
}

/// Parses `git status --porcelain -z`. NUL separators keep accented and spaced file names intact
/// (the plain format prints them quoted and escaped). A file with both staged and unstaged
/// changes yields two entries, one per section of the panel.
fn parse_status(output: &str, root: &Path) -> Vec<Value> {
    let mut files = Vec::new();
    let mut parts = output.split('\0');
    while let Some(record) = parts.next() {
        let (Some(status), Some(path)) = (record.get(..2), record.get(3..)) else { continue };
        if path.is_empty() {
            continue;
        }
        let index = status.chars().next().unwrap_or(' ');
        let worktree = status.chars().nth(1).unwrap_or(' ');
        // Renames and copies are followed by a second field: the original path.
        if matches!(index, 'R' | 'C') || matches!(worktree, 'R' | 'C') {
            parts.next();
        }
        let abs_path = absolute(root, path);
        let mut push = |status: String, staged: bool| files.push(json!({ "path": path, "absPath": abs_path, "status": status, "staged": staged }));

        if index == 'U' || worktree == 'U' || (index == worktree && matches!(index, 'A' | 'D')) {
            push(status.to_string(), false); // conflict
            continue;
        }
        if index != ' ' && index != '?' {
            push(index.to_string(), true);
        }
        if worktree != ' ' {
            push(worktree.to_string(), false);
        }
    }
    files
}

fn outcome(out: GitOutput) -> Value {
    if out.ok {
        return json!({ "success": true });
    }
    let message = if out.stderr.is_empty() { &out.stdout } else { &out.stderr };
    json!({ "success": false, "error": message.trim() })
}

#[tauri::command]
pub async fn git_status(repo_path: PathBuf) -> Value {
    let out = run(&["status", "--porcelain", "-z", "-uall"], &repo_path).await;
    if out.ok {
        return json!({ "success": true, "files": parse_status(&out.stdout, &repo_root(&repo_path).await) });
    }
    // No error text for the ordinary "not a repo" case, so the panel shows its translated message.
    if out.stderr.to_lowercase().contains("not a git repository") {
        return json!({ "success": false, "files": [] });
    }
    json!({ "success": false, "files": [], "error": out.stderr.trim() })
}

#[tauri::command]
pub async fn git_branch(repo_path: PathBuf) -> Value {
    json!({ "success": true, "branch": run(&["branch", "--show-current"], &repo_path).await.stdout.trim() })
}

#[tauri::command]
pub async fn git_list_branches(repo_path: PathBuf) -> Value {
    let (list, head) = tokio::join!(
        run(&["for-each-ref", "--format=%(refname:short)", "refs/heads"], &repo_path),
        run(&["branch", "--show-current"], &repo_path)
    );
    if !list.ok {
        return json!({ "success": false, "branches": [], "current": "" });
    }
    let branches: Vec<&str> = list.stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    json!({ "success": true, "branches": branches, "current": head.stdout.trim() })
}

#[tauri::command]
pub async fn git_checkout(repo_path: PathBuf, branch: String) -> Value {
    if branch.starts_with('-') {
        return json!({ "success": false, "error": "Invalid branch name" });
    }
    outcome(run(&["checkout", &branch, "--"], &repo_path).await)
}

#[tauri::command]
pub async fn git_stage(repo_path: PathBuf, file: Option<String>) -> Value {
    let root = repo_root(&repo_path).await;
    outcome(match &file {
        Some(file) => run(&["add", "-A", "--", file], &root).await,
        None => run(&["add", "-A"], &root).await,
    })
}

/// No explicit HEAD: it doesn't exist yet before a repository's first commit.
#[tauri::command]
pub async fn git_unstage(repo_path: PathBuf, file: Option<String>) -> Value {
    let root = repo_root(&repo_path).await;
    outcome(match &file {
        Some(file) => run(&["reset", "-q", "--", file], &root).await,
        None => run(&["reset", "-q"], &root).await,
    })
}

#[tauri::command]
pub async fn git_commit(repo_path: PathBuf, message: String) -> Value {
    if message.trim().is_empty() {
        return json!({ "success": false, "error": "Empty commit message" });
    }
    outcome(run(&["commit", "-m", &message], &repo_path).await)
}

#[tauri::command]
pub async fn git_push(repo_path: PathBuf) -> Value {
    outcome(run(&["push"], &repo_path).await)
}

#[tauri::command]
pub async fn git_pull(repo_path: PathBuf) -> Value {
    outcome(run(&["pull"], &repo_path).await)
}

/// Tracked files go back to their last staged or committed version; untracked ones are removed.
#[tauri::command]
pub async fn git_discard(repo_path: PathBuf, file: String) -> Value {
    let root = repo_root(&repo_path).await;
    let tracked = run(&["ls-files", "--error-unmatch", "--", &file], &root).await.ok;
    outcome(if tracked { run(&["checkout", "--", &file], &root).await } else { run(&["clean", "-fd", "--", &file], &root).await })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_records() {
        let out = "MM both.txt\0R  new name.txt\0old.txt\0?? ñandú.txt\0UU clash.txt\0";
        let got: Vec<(String, String, bool)> = parse_status(out, Path::new("repo"))
            .iter()
            .map(|f| (f["path"].as_str().unwrap().into(), f["status"].as_str().unwrap().into(), f["staged"].as_bool().unwrap()))
            .collect();
        let want = [("both.txt", "M", true), ("both.txt", "M", false), ("new name.txt", "R", true), ("ñandú.txt", "?", false), ("clash.txt", "UU", false)];
        assert_eq!(got, want.map(|(p, s, staged)| (p.to_string(), s.to_string(), staged)));
    }
}
