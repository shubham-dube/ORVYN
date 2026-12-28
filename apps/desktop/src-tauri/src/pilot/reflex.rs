//! Wishes that need no AI (spec 0039): one clear thing, said plainly. Anything else is left to the planner.
use super::eyes::{fold, Scene};
use super::plan::{Act, Step};

pub fn reflex(wish: &str, scene: &Scene, apps: &[String]) -> Option<Step> {
    let raw = wish.trim().trim_end_matches(['.', '!']).trim();
    let mut w = raw;
    for polite in ["hey orvyn", "orvyn", "please", "can you", "could you", "now", "just"] {
        if let Some(rest) = strip(w, polite) {
            w = rest.trim_start_matches([',', ' ']);
        }
    }
    let w = w.strip_suffix(" please").unwrap_or(w).trim();
    let low = fold(w);
    match low.as_str() {
        "scroll down" | "scroll up" => return Some(Step::new(Act::Scroll).text(&low[7..])),
        "mute" | "unmute" => return Some(key("mute")),
        "volume up" | "louder" => return Some(times(key("volumeup"), 5)),
        "volume down" | "quieter" => return Some(times(key("volumedown"), 5)),
        "play" | "pause" | "play music" | "pause music" => return Some(key("playpause")),
        "next song" | "next track" => return Some(key("nexttrack")),
        "previous song" | "previous track" => return Some(key("prevtrack")),
        "copy" => return Some(key("ctrl+c")),
        "paste" => return Some(key("ctrl+v")),
        "undo" => return Some(key("ctrl+z")),
        "save" => return Some(key("ctrl+s")),
        "go back" => return Some(key("alt+left")),
        "show desktop" | "show the desktop" => return Some(key("win+d")),
        "new tab" => return Some(key("ctrl+t")),
        _ => {}
    }
    for v in ["set volume to ", "volume to ", "set the volume to ", "volume "] {
        if let Some(n) = low.strip_prefix(v) {
            let n: u8 = n.trim_end_matches(['%', ' ']).parse().ok().filter(|n| *n <= 100)?;
            return Some(Step::new(Act::Volume).text(n.to_string()));
        }
    }
    for (verb, act) in [
        ("right click on", Act::RightClick),
        ("right click", Act::RightClick),
        ("right-click", Act::RightClick),
        ("double click on", Act::DoubleClick),
        ("double click", Act::DoubleClick),
        ("double-click", Act::DoubleClick),
        ("click on", Act::Click),
        ("click", Act::Click),
        ("tap", Act::Click),
        ("hover over", Act::Hover),
        ("hover", Act::Hover),
    ] {
        if let Some(rest) = strip(w, verb) {
            let name = bare(rest);
            let s = Step::new(act).name(name);
            // only when one control has exactly this name
            let hit = scene.find(&s, scene).ok().filter(|c| fold(&c.name) == fold(name))?;
            return hit.enabled.then_some(s);
        }
    }
    if let Some(rest) = strip(w, "press").or_else(|| strip(w, "hit")) {
        let k = fold(rest).replace(" plus ", "+").replace(' ', "+");
        return crate::pc::deck::combo(&k).map(|_| key(&k));
    }
    if let Some(rest) = strip(w, "type") {
        // "type hello and send it" is more than typing
        return (!fold(rest).contains(" and ") && !fold(rest).contains(" then ") && !fold(rest).contains(" in "))
            .then(|| Step::new(Act::Type).text(bare(rest)));
    }
    if let Some(what) = close(&fold(bare(w))) {
        // exactly one window: with two of them it is for a person or an AI to say which
        let mut hits = std::iter::once(&scene.title)
            .chain(scene.others.iter())
            .filter(|t| fold(t).contains(&what));
        return match (hits.next(), hits.next()) {
            (Some(t), None) => Some(Step::new(Act::Close).text(t.clone())),
            _ => None,
        };
    }
    for verb in ["open up", "open", "launch", "start", "go to", "switch to"] {
        let Some(rest) = strip(w, verb) else { continue };
        let what = bare(rest);
        if let Some(url) = web(what) {
            return Some(Step::new(Act::Open).text(url));
        }
        let f = fold(what);
        let f = f.strip_prefix("the ").unwrap_or(&f);
        let f = f.strip_suffix(" app").unwrap_or(f);
        if verb == "switch to" {
            let mut hits = scene.others.iter().filter(|t| fold(t).contains(f));
            return match (hits.next(), hits.next()) {
                (Some(t), None) => Some(Step::new(Act::Focus).text(t.clone())),
                _ => None,
            };
        }
        return app(f, apps).map(|a| Step::new(Act::Open).text(a));
    }
    None
}

/// "close paint", "close the calculator app": a window by its name. Which tab, or "this", is for an AI to see.
fn close(f: &str) -> Option<String> {
    let what = f.strip_prefix("close ").or_else(|| f.strip_prefix("quit "))?;
    let what = what.strip_prefix("the ").unwrap_or(what);
    let what = [" app", " window", " program"]
        .iter()
        .find_map(|x| what.strip_suffix(x))
        .unwrap_or(what);
    let vague = [
        "this",
        "it",
        "that",
        "all",
        "everything",
        "tab",
        "tabs",
        "window",
        "windows",
        "app",
        "apps",
    ];
    let plain = what.chars().count() >= 3
        && what.split(' ').count() <= 3
        && !what.split(' ').any(|w| vague.contains(&w) || w == "and");
    plain.then(|| what.to_owned())
}

/// "apply to these jobs: https://…": Apply's work (spec 0036), not Pilot's. Only for links in my own words.
pub fn job_links(wish: &str) -> usize {
    let words: Vec<_> = wish.split_whitespace().collect();
    let apply = words.iter().take(12).any(|w| {
        let w = fold(w);
        w == "apply" || w == "apply:"
    });
    let link = |w: &&&str| {
        let w = w.to_lowercase();
        w.contains("https://") || w.contains("http://")
    };
    if apply {
        words.iter().filter(link).count()
    } else {
        0
    }
}

/// What Windows' own apps are called in a command, by people and AIs alike.
pub fn short(n: &str) -> Option<&'static str> {
    Some(match n {
        "calc" => "calculator",
        "notepad" => "notepad",
        "mspaint" => "paint",
        "msedge" => "microsoft edge",
        "explorer" => "file explorer",
        "taskmgr" => "task manager",
        "winword" => "word",
        "powerpnt" => "powerpoint",
        "wt" => "terminal",
        "code" | "vscode" | "vs code" => "visual studio code",
        _ => return None,
    })
}

/// The one installed app with this name: "chrome" is "Google Chrome".
pub fn app<'a>(name: &str, apps: &'a [String]) -> Option<&'a String> {
    let n = fold(name);
    if n.is_empty() {
        return None;
    }
    let n = n.strip_suffix(".exe").unwrap_or(&n);
    let n = short(n).unwrap_or(n);
    if let Some(a) = apps.iter().find(|a| fold(a) == n) {
        return Some(a);
    }
    let mut hits = apps.iter().filter(|a| {
        let f = fold(a);
        f.strip_suffix(n).is_some_and(|x| x.ends_with(' ')) || f.strip_prefix(n).is_some_and(|x| x.starts_with(' '))
    });
    match (hits.next(), hits.next()) {
        (Some(a), None) => Some(a),
        _ => None,
    }
}

fn web(s: &str) -> Option<String> {
    let l = s.to_lowercase();
    if l.starts_with("https://") || l.starts_with("http://") {
        return Some(s.into());
    }
    let host = l.split('/').next()?;
    let ends = [
        ".com", ".in", ".org", ".net", ".io", ".dev", ".app", ".ai", ".co", ".gov.in",
    ];
    (!s.contains([' ', '\\', ':', '@']) && ends.iter().any(|e| host.ends_with(e)) && host.len() > 4)
        .then(|| format!("https://{s}"))
}

fn strip<'a>(s: &'a str, word: &str) -> Option<&'a str> {
    let head = s.get(..word.len())?;
    let rest = &s[word.len()..];
    (head.eq_ignore_ascii_case(word) && rest.starts_with([' ', ','])).then(|| rest.trim_start())
}
fn bare(s: &str) -> &str {
    let s = s.trim().trim_matches(['"', '“', '”', '\'']);
    let s = strip(s, "the").unwrap_or(s);
    s.strip_suffix(" button")
        .unwrap_or(s)
        .trim_matches(['"', '“', '”', '\''])
}
fn key(k: &str) -> Step {
    Step::new(Act::Key).text(k)
}
fn times(mut s: Step, n: u8) -> Step {
    s.times = Some(n);
    s
}

#[cfg(test)]
mod tests {
    use super::super::eyes::tests::{control, scene};
    use super::*;

    #[test]
    fn plain_wishes_need_no_ai() {
        let apps: Vec<String> = [
            "Google Chrome",
            "Notepad",
            "Visual Studio Code",
            "Visual Studio 2022",
            "Word",
        ]
        .map(Into::into)
        .into();
        let mut s = scene(
            "a.exe",
            "A",
            vec![
                control(1, "button", "Save"),
                control(2, "button", "Open file"),
                control(3, "button", "Open folder"),
            ],
        );
        s.others = vec!["Inbox - Gmail".into()];
        let r = |w: &str| reflex(w, &s, &apps).map(|x| (x.act, x.text.or(x.name).unwrap_or_default()));
        let is = |a: Act, t: &str| Some((a, t.to_owned()));
        assert_eq!(r("Open Chrome."), is(Act::Open, "Google Chrome"));
        assert_eq!(r("please open the Notepad app"), is(Act::Open, "Notepad"));
        assert_eq!(r("open youtube.com"), is(Act::Open, "https://youtube.com"));
        assert_eq!(r("click on the Save button"), is(Act::Click, "Save"));
        assert_eq!(r("right click save"), is(Act::RightClick, "save"));
        assert_eq!(r("press ctrl s"), is(Act::Key, "ctrl+s"));
        assert_eq!(r("type hello world"), is(Act::Type, "hello world"));
        assert_eq!(r("switch to gmail"), is(Act::Focus, "Inbox - Gmail"));
        assert_eq!(r("volume 40%"), is(Act::Volume, "40"));
        for ai in [
            "open visual studio",
            "open chrome and search cats",
            "click open",
            "click Print",
            "type hi and send it",
            "volume 400",
            "what is on my screen",
            "openchrome",
            "press the green button",
            "",
        ] {
            assert_eq!(r(ai), None, "{ai}");
        }
    }
}
