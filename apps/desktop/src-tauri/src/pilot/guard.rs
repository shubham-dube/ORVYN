//! What waits for a person's yes. Decided here by rules over the real control, window and command; the AI's own warning
//! can only add to it (ADR-0036).
use super::eyes::{fold, Control, Scene};
use super::plan::{Act, Risk, Step};

const PAY: &[&str] = &[
    "pay",
    "buy",
    "purchase",
    "place order",
    "order now",
    "checkout",
    "subscribe",
    "donate",
    "transfer",
    "recharge",
    "withdraw",
    "invest",
    "sell",
    "top up",
    "add money",
];
const SEND: &[&str] = &[
    "send",
    "submit",
    "post",
    "publish",
    "tweet",
    "share now",
    "call",
    "video call",
    "voice call",
    "easy apply",
    "schedule send",
    "go live",
    "invite",
    "send now",
];
const DELETE: &[&str] = &[
    "delete",
    "remove",
    "erase",
    "discard",
    "uninstall",
    "format",
    "reset",
    "empty recycle bin",
    "empty bin",
    "empty trash",
    "clear all",
    "clear data",
    "clear history",
    "don't save",
    "don’t save",
    "move to trash",
    "move to bin",
    "overwrite",
    "replace",
    "replace all",
    "wipe",
    "force push",
    "discard changes",
    "discard all changes",
    "deactivate",
    "cancel subscription",
];
const INSTALL: &[&str] = &[
    "install",
    "install now",
    "run anyway",
    "keep anyway",
    "download and install",
    "add extension",
    "get",
];
const SECURITY: &[&str] = &[
    "allow",
    "grant",
    "authorize",
    "authorise",
    "trust",
    "disable",
    "turn off",
    "change password",
    "change pin",
    "allow access",
    "give access",
    "accept and continue",
    "sign out",
    "log out",
    "turn on remote desktop",
];
/// What these do depends on the question above them.
const CONFIRM: &[&str] = &[
    "yes",
    "ok",
    "confirm",
    "continue",
    "proceed",
    "yes to all",
    "i agree",
    "agree",
    "accept",
    "done",
    "next",
    "apply",
];

const TERMINALS: &[&str] = &[
    "windowsterminal",
    "powershell",
    "pwsh",
    "cmd",
    "conhost",
    "openconsole",
    "mintty",
    "alacritty",
    "wezterm-gui",
    "warp",
    "putty",
    "bash",
    "wsl",
    "tabby",
    "hyper",
    "powershell_ise",
];
const MESSENGERS: &[&str] = &[
    "whatsapp",
    "telegram",
    "slack",
    "discord",
    "teams",
    "outlook",
    "gmail",
    "messenger",
    "instagram",
    "linkedin",
    "messages",
    "signal",
    "skype",
    "google chat",
    "inbox",
    "mail",
    "facebook",
    "compose",
    "x.com",
    "twitter",
    "reddit",
    "chat | orvyn",
];

/// "pay" fits "Pay ₹500" and "Pay now", not "Payments".
fn says(name: &str, words: &[&str]) -> bool {
    let n = fold(name);
    words.iter().any(|w| {
        n.match_indices(w).any(|(i, _)| {
            let before = n[..i].chars().next_back();
            let after = n[i + w.len()..].chars().next();
            before.is_none_or(|c| !c.is_alphanumeric()) && after.is_none_or(|c| !c.is_alphanumeric())
        })
    })
}

fn risk_in(name: &str) -> Option<Risk> {
    [
        (PAY, Risk::Pay),
        (DELETE, Risk::Delete),
        (SEND, Risk::Send),
        (INSTALL, Risk::Install),
        (SECURITY, Risk::Security),
    ]
    .into_iter()
    .find(|(w, _)| says(name, w))
    .map(|(_, r)| r)
}

fn terminal(scene: &Scene, on: Option<&Control>) -> bool {
    let p = scene.program.to_lowercase();
    TERMINALS.contains(&p.trim_end_matches(".exe"))
        || (p == "explorer.exe" && fold(&scene.title) == "run")
        || on
            .or_else(|| scene.focused())
            .is_some_and(|c| fold(&c.name).contains("terminal"))
}

fn messenger(scene: &Scene) -> bool {
    says(&scene.title, MESSENGERS) || says(scene.program.trim_end_matches(".exe"), MESSENGERS)
}

/// Pressing this control.
fn press(c: &Control, scene: &Scene) -> Option<Risk> {
    // typing into a field called "Send to" is not sending; a long text that has the word in it is not a button
    if matches!(c.role, "edit" | "text" | "document" | "window") || c.name.chars().count() > 80 {
        return None;
    }
    risk_in(&c.name).or_else(|| {
        let asks = CONFIRM.contains(&fold(&c.name).as_str()) && scene.controls.len() <= 60;
        let around = asks.then(|| {
            std::iter::once(scene.title.as_str())
                .chain(scene.controls.iter().map(|x| x.name.as_str()))
                .find_map(risk_in)
        });
        around.flatten()
    })
}

/// Enter: sends in a messenger, runs in a terminal, presses the button that has the focus.
fn enter(scene: &Scene, on: Option<&Control>) -> Option<Risk> {
    if messenger(scene) {
        return Some(Risk::Send);
    }
    let c = on.or_else(|| scene.focused());
    if let Some(r) = c.and_then(|c| press(c, scene)) {
        return Some(r);
    }
    // a small window that asks something: Enter takes its main button
    let small = scene.controls.len() <= 25 && !scene.controls.iter().any(|c| c.role == "edit");
    small
        .then(|| {
            scene
                .controls
                .iter()
                .filter(|c| c.role == "button")
                .find_map(|c| press(c, scene))
        })
        .flatten()
}

/// `on`: the control the step will really hit. `typed`: what this batch has typed into the same line before.
pub fn risk(step: &Step, scene: &Scene, on: Option<&Control>, typed: &str) -> Option<Risk> {
    let by_rule = match step.act {
        Act::Click | Act::DoubleClick => on
            .and_then(|c| press(c, scene))
            // nothing known there: what the AI calls it
            .or_else(|| on.is_none().then(|| step.name.as_deref().and_then(risk_in)).flatten()),
        Act::Drag => says(scene.title.as_str(), &["recycle bin"]).then_some(Risk::Delete),
        Act::Run => (!harmless(step.text.as_deref().unwrap_or(""))).then_some(Risk::Command),
        // words that would be done later as if I had said them
        Act::Later => step
            .text
            .as_deref()
            .is_some_and(|t| !t.trim().is_empty())
            .then_some(Risk::Command),
        Act::Code => Some(Risk::Command),
        Act::Open => open(step.text.as_deref().unwrap_or("")),
        Act::Type => {
            let text = step.text.as_deref().unwrap_or("");
            let sends = step.enter || text.contains(['\n', '\r']);
            if sends && terminal(scene, on) {
                (!harmless(&format!("{typed}{text}"))).then_some(Risk::Command)
            } else if sends {
                enter(scene, on)
            } else {
                None
            }
        }
        Act::Key => key(&fold(step.text.as_deref().unwrap_or("")), scene, typed),
        _ => None,
    };
    // to be told something is no risk, whatever the AI thinks of it: the command it looks with only reads
    if step.act == Act::Later && by_rule.is_none() {
        return None;
    }
    by_rule.or(step.risk)
}

fn key(k: &str, scene: &Scene, typed: &str) -> Option<Risk> {
    let parts: Vec<_> = k.split('+').map(str::trim).collect();
    let last = *parts.last()?;
    let ctrl = parts.contains(&"ctrl") || parts.contains(&"control");
    match last {
        "enter" | "return" if ctrl => Some(Risk::Send),
        "enter" | "return" if terminal(scene, None) => (typed.is_empty() || !harmless(typed)).then_some(Risk::Command),
        "enter" | "return" => enter(scene, None),
        "space" => scene.focused().and_then(|c| press(c, scene)),
        "delete" | "del"
            if parts.contains(&"shift") || scene.program.eq_ignore_ascii_case("explorer.exe") || messenger(scene) =>
        {
            Some(Risk::Delete)
        }
        // the letters of a terminal's history or a paste may be anything
        "v" if ctrl && terminal(scene, None) => Some(Risk::Command),
        _ => None,
    }
}

const RUNS: [&str; 18] = [
    "exe", "bat", "cmd", "com", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "hta", "msi", "msix", "scr", "reg",
    "lnk", "jar",
];

/// A program file is not opened unasked. A name without a path is looked up among the installed apps only.
fn open(what: &str) -> Option<Risk> {
    let w = what.trim().to_lowercase();
    if w.starts_with("http://") || w.starts_with("https://") {
        return None;
    }
    let path = w.contains('\\') || w.contains('/') || w.contains(':');
    let ext = w.trim_end_matches(['"', '.', ' ']).rsplit('.').next().unwrap_or("");
    ((path && RUNS.contains(&ext)) || w.starts_with("\\\\") || w.starts_with("//")).then_some(Risk::Command)
}

/// A command that only looks, builds or tests. Anything not understood completely is not harmless.
pub fn harmless(line: &str) -> bool {
    let l = line.trim();
    if l.is_empty() {
        return true;
    }
    let low = l.to_lowercase();
    // what must not be read to an AI
    if [
        ".env",
        ".ssh",
        "id_rsa",
        "id_ed25519",
        ".pem",
        ".pfx",
        "credential",
        "password",
        "secret",
        "login data",
        ".aws",
        ".npmrc",
        "token",
        "keys.md",
        "key.json",
    ]
    .iter()
    .any(|x| low.contains(x))
    {
        return false;
    }
    // no redirections, other programs, other computers, or a second line
    if l.contains(['`', '<', '>', '&', '\n', '\r', '\0']) || l.contains("\\\\") || l.contains("//") {
        return false;
    }
    // nor variables and blocks, unless they are only for counting
    if l.contains(['$', '(', ')', '{', '}', '@', '%', '?', '[']) {
        return super::looks::only_looks(l);
    }
    l.split([';', '|']).all(|part| {
        let mut w: Vec<&str> = part.split_whitespace().collect();
        // git -C <folder>. The small -c sets any option, and an option can name a program to run
        if w.len() > 3 && w[0].eq_ignore_ascii_case("git") && w[1] == "-C" && !w[2].starts_with('-') {
            w.drain(1..3);
        }
        let low: Vec<String> = w.iter().map(|x| x.to_lowercase()).collect();
        known(&low.iter().map(String::as_str).collect::<Vec<_>>())
    })
}

/// One command, in small letters, that only looks, builds or tests.
pub fn known(w: &[&str]) -> bool {
    {
        match w.first().copied() {
            None => false,
            Some(
                "ls" | "dir" | "gci" | "get-childitem" | "cat" | "type" | "gc" | "get-content" | "pwd" | "get-location"
                | "cd" | "set-location" | "echo" | "write-output" | "get-date" | "get-process" | "gps"
                | "select-string" | "sls" | "select-object" | "select" | "sort-object" | "sort" | "measure-object"
                | "measure" | "test-path" | "resolve-path" | "get-item" | "get-command" | "format-table" | "ft"
                | "format-list" | "fl" | "out-string" | "whoami" | "hostname" | "tree" | "findstr" | "where.exe"
                | "systeminfo" | "tasklist" | "get-computerinfo" | "get-volume" | "get-psdrive" | "ipconfig" | "rg",
            ) => !w.iter().any(|x| {
                x.starts_with("--pre")
                    || x.starts_with("/release")
                    || x.starts_with("/flushdns")
                    || x.starts_with("/renew")
            }),
            Some("git") => {
                let safe = matches!(
                    w.get(1).copied(),
                    Some(
                        "status"
                            | "diff"
                            | "log"
                            | "show"
                            | "add"
                            | "fetch"
                            | "blame"
                            | "rev-parse"
                            | "ls-files"
                            | "commit"
                            | "switch"
                    )
                ) || (w.get(1) == Some(&"branch")
                    && w[2..]
                        .iter()
                        .all(|x| matches!(*x, "--show-current" | "--list" | "--all" | "-a" | "-r" | "-v" | "-vv")));
                safe && !w.iter().any(|x| {
                    x.starts_with("--output")
                        || x.starts_with("--ext")
                        || x.starts_with("--upload-pack")
                        || matches!(*x, "-f" | "--force" | "--discard-changes" | "--amend" | "--no-verify")
                })
            }
            Some("npm" | "pnpm" | "yarn" | "bun") => match w.get(1).copied() {
                Some("run") => w.get(2).is_some_and(|s| script(s)),
                Some(s) => script(s),
                None => false,
            },
            Some("cargo") => {
                matches!(
                    w.get(1).copied(),
                    Some("build" | "check" | "test" | "clippy" | "fmt" | "run" | "tree" | "doc")
                ) && !w.iter().any(|x| x.starts_with("--config"))
            }
            Some("flutter" | "dart") => matches!(
                w.get(1).copied(),
                Some("analyze" | "test" | "build" | "run" | "doctor" | "devices" | "format")
            ),
            Some("tsc" | "eslint" | "prettier" | "pytest" | "ruff" | "mypy") => true,
            Some("node" | "python" | "java" | "rustc" | "go") => {
                w.len() == 2 && matches!(w[1], "--version" | "-v" | "-version" | "version")
            }
            Some("code" | "antigravity" | "cursor") => w[1..].iter().all(|x| !x.starts_with('-')),
            _ => false,
        }
    }
}
fn script(s: &str) -> bool {
    let first = s.split(':').next().unwrap_or("");
    matches!(
        first,
        "dev" | "start" | "build" | "test" | "lint" | "typecheck" | "check" | "format" | "e2e" | "preview"
    )
}

#[cfg(test)]
mod tests {
    use super::super::eyes::tests::{control, scene};
    use super::*;

    fn click(name: &str, s: &Scene) -> Option<Risk> {
        let c = s.controls.iter().find(|c| c.name == name).unwrap();
        risk(&Step::new(Act::Click), s, Some(c), "")
    }

    #[test]
    fn buttons_that_pay_send_delete_install_or_open_a_door_wait() {
        let all = [
            ("Pay ₹4,999", Some(Risk::Pay)),
            ("Place Order", Some(Risk::Pay)),
            ("Send", Some(Risk::Send)),
            ("Submit application", Some(Risk::Send)),
            ("Delete", Some(Risk::Delete)),
            ("Don’t save", Some(Risk::Delete)),
            ("Install", Some(Risk::Install)),
            ("Allow", Some(Risk::Security)),
            ("Payments", None),
            ("Sender", None),
            ("Save", None),
            ("Search", None),
            ("Undelete", None),
            ("Settings", None),
        ];
        for (name, want) in all {
            let s = scene("a.exe", "A", vec![control(1, "button", name)]);
            assert_eq!(click(name, &s), want, "{name}");
        }
    }

    #[test]
    fn yes_means_what_the_question_says() {
        let ask = scene(
            "explorer.exe",
            "Delete File",
            vec![control(1, "text", "Are you sure?"), control(2, "button", "Yes")],
        );
        assert_eq!(click("Yes", &ask), Some(Risk::Delete));
        let mut step = Step::new(Act::Key).text("enter");
        assert_eq!(risk(&step, &ask, None, ""), Some(Risk::Delete));
        step.text = Some("ctrl+enter".into());
        assert_eq!(risk(&step, &scene("a.exe", "A", vec![]), None, ""), Some(Risk::Send));
        let fine = scene(
            "a.exe",
            "Setup name",
            vec![control(1, "edit", "Name"), control(2, "button", "OK")],
        );
        assert_eq!(click("OK", &fine), None);
    }

    #[test]
    fn the_ai_can_add_a_warning_but_not_take_one_away() {
        let s = scene(
            "a.exe",
            "A",
            vec![control(1, "button", "Go"), control(2, "button", "Send")],
        );
        let mut step = Step::new(Act::Click);
        step.risk = Some(Risk::Pay);
        assert_eq!(risk(&step, &s, Some(&s.controls[0]), ""), Some(Risk::Pay));
        step.risk = None;
        assert_eq!(risk(&step, &s, Some(&s.controls[1]), ""), Some(Risk::Send));
        // a point with nothing known under it, that the AI itself calls Send
        assert_eq!(
            risk(&Step::new(Act::Click).name("Send"), &s, None, ""),
            Some(Risk::Send)
        );
    }

    #[test]
    fn enter_in_a_chat_sends_and_in_a_terminal_runs() {
        let mut t = Step::new(Act::Type).text("hello");
        let chat = scene("chrome.exe", "WhatsApp - Google Chrome", vec![]);
        assert_eq!(risk(&t, &chat, None, ""), None);
        t.enter = true;
        assert_eq!(risk(&t, &chat, None, ""), Some(Risk::Send));
        assert_eq!(
            risk(
                &t,
                &scene("chrome.exe", "Google", vec![control(1, "edit", "Search")]),
                None,
                ""
            ),
            None
        );
        let term = scene("WindowsTerminal.exe", "PowerShell", vec![]);
        assert_eq!(risk(&t, &term, None, ""), Some(Risk::Command));
        assert_eq!(risk(&Step::new(Act::Type).text("git status\n"), &term, None, ""), None);
        // typed in two parts, then Enter by itself
        assert_eq!(
            risk(&Step::new(Act::Key).text("enter"), &term, None, "rm -r x"),
            Some(Risk::Command)
        );
        assert_eq!(
            risk(&Step::new(Act::Key).text("enter"), &term, None, ""),
            Some(Risk::Command)
        );
        let mut code = scene("Code.exe", "a.rs", vec![control(1, "edit", "Terminal 1, pwsh")]);
        code.controls[0].focused = true;
        assert_eq!(
            risk(&Step::new(Act::Type).text("del x\n"), &code, None, ""),
            Some(Risk::Command)
        );
    }

    #[test]
    fn only_known_commands_run_unasked() {
        for ok in [
            "git status",
            "Get-ChildItem -Recurse | Select-String foo",
            "cargo test",
            "pnpm run test:unit",
            "flutter analyze",
            "git commit -m \"fix\"",
            "code D:\\Projects",
        ] {
            assert!(harmless(ok), "{ok}");
        }
        for bad in [
            "rm -r x",
            "git push",
            "git push --force",
            "git commit --amend",
            "git branch -D main",
            "npm install x",
            "ls; rm x",
            "ls | iex",
            "echo hi > a.txt",
            "cat .env",
            "type C:\\Users\\me\\.ssh\\id_rsa",
            "echo $env:KEY",
            "ls (rm x)",
            "dir \\\\host\\share",
            "curl https://x",
            "python a.py",
            "ls\nrm x",
            "git -c core.pager=x log",
            "Get-Process & calc",
            "git diff --output=x",
            "powershell -c ls",
            "ipconfig /release",
        ] {
            assert!(!harmless(bad), "{bad}");
        }
    }

    #[test]
    fn program_files_are_not_opened_unasked() {
        for (what, want) in [
            ("Chrome", None),
            ("https://x.com/a.exe", None),
            ("C:\\a\\b.pdf", None),
            ("C:\\Downloads\\x.exe", Some(Risk::Command)),
            ("D:/x.ps1", Some(Risk::Command)),
            ("\\\\host\\a.txt", Some(Risk::Command)),
        ] {
            assert_eq!(
                risk(&Step::new(Act::Open).text(what), &scene("a.exe", "A", vec![]), None, ""),
                want,
                "{what}"
            );
        }
    }

    #[test]
    fn git_in_another_folder_only_looks_too_but_takes_no_options() {
        for ok in [
            r"git -C D:\a\b branch --show-current",
            r"cd D:\a; git branch -a",
            "git -C D:/a status",
        ] {
            assert!(harmless(ok), "{ok}");
        }
        for no in [
            "git -c core.pager=calc log",
            "git -c alias.status=!calc status",
            "git -C D:/a push",
            "git branch -D main",
            "git branch new",
        ] {
            assert!(!harmless(no), "{no}");
        }
    }
}
