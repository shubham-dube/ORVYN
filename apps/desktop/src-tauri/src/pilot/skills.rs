//! Tasks that worked, kept to be done again without asking an AI (spec 0039 step 3). A skill is the steps in a form that
//! doesn't depend on that day's screen. Each step is still checked, and still asks for a yes, when it is done again.
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::eyes::{Control, Scene};
use super::guard;
use super::plan::{Act, Step};

const MOST: usize = 200;
/// what differs from one time to the next, in the wish and in the steps
const SLOT: &str = "{}";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Skill {
    /// in small letters, maybe with one `{}`
    pub wish: String,
    pub steps: Vec<Step>,
    /// the program in front when it was done
    pub end: String,
    pub say: String,
    #[serde(default)]
    pub used: u32,
}

/// A step as it can be done another day; None when it can't be.
pub fn portable(step: &Step, on: Option<&Control>, scene: &Scene) -> Option<Step> {
    let mut s = step.clone();
    (s.id, s.x, s.y) = (None, None, None);
    match step.act {
        // what it prints was the point of it, and that changes
        Act::Run if guard::harmless(step.text.as_deref().unwrap_or("")) => return None,
        Act::Drag | Act::Later | Act::Code => return None,
        _ => {}
    }
    if step.has_target() {
        let c = on.filter(|c| !c.name.trim().is_empty())?;
        // two of the same name: nothing would tell them apart
        if scene
            .controls
            .iter()
            .filter(|o| o.role == c.role && o.name == c.name)
            .count()
            != 1
        {
            return None;
        }
        (s.name, s.role) = (Some(c.name.clone()), Some(c.role.to_owned()));
    }
    Some(s)
}

/// Small letters and single spaces; every other sign stays, as it belongs to what is searched for.
fn small(s: &str) -> String {
    s.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ")
}
fn clean(wish: &str) -> String {
    small(wish.trim().trim_end_matches(['.', '!', '?']))
}

/// The words of a web address's query, readable: `q=lofi+beats` holds "lofi beats".
fn asked(url: &str) -> Vec<(String, String)> {
    let Some((_, q)) = url.split_once('?') else {
        return vec![];
    };
    q.split('#')
        .next()
        .unwrap_or("")
        .split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(_, v)| {
            let raw = v.replace('+', " ");
            let mut out = vec![];
            let b = raw.as_bytes();
            let mut i = 0;
            while i < b.len() {
                let hex = (b[i] == b'%').then(|| raw.get(i + 1..i + 3)).flatten();
                if let Some(x) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    out.push(x);
                    i += 3;
                } else {
                    out.push(b[i]);
                    i += 1;
                }
            }
            (v.to_owned(), String::from_utf8_lossy(&out).into_owned())
        })
        .collect()
}
fn in_url(words: &str) -> String {
    words
        .bytes()
        .map(|b| match b {
            b' ' => "+".into(),
            b if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) => (b as char).to_string(),
            b => format!("%{b:02X}"),
        })
        .collect()
}

impl Skill {
    pub fn new(wish: &str, mut steps: Vec<Step>, end: String, say: String) -> Self {
        let mut wish = clean(wish);
        // the words that went as they were into a search or a field are what changes; only when they are all of it
        let mut found: Option<String> = None;
        for s in &steps {
            let Some(t) = s.text.as_deref() else { continue };
            let whole = match s.act {
                Act::Type => vec![small(t)],
                Act::Open => asked(t).into_iter().map(|(_, w)| small(&w)).collect(),
                _ => vec![],
            };
            for w in whole {
                let i = wish.find(&w).filter(|_| w.chars().count() >= 3);
                let Some(i) = i else { continue };
                let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
                let rest = wish.replacen(&w, "", 1).split_whitespace().count();
                if edge(wish[..i].chars().next_back())
                    && edge(wish[i + w.len()..].chars().next())
                    && rest >= 2
                    && wish.matches(&w).count() == 1
                {
                    found = Some(w);
                }
            }
        }
        if let Some(w) = found {
            wish = wish.replacen(&w, SLOT, 1);
            for s in &mut steps {
                let Some(t) = s.text.clone() else { continue };
                match s.act {
                    Act::Type if small(&t) == w => s.text = Some(SLOT.into()),
                    Act::Open => {
                        if let Some((raw, _)) = asked(&t).into_iter().find(|(_, x)| small(x) == w) {
                            s.text = Some(t.replacen(&format!("={raw}"), &format!("={SLOT}"), 1));
                        }
                    }
                    _ => {}
                }
                // what was waited for named the old words
                if s.until.as_deref().is_some_and(|u| small(u).contains(&w)) {
                    s.until = None;
                }
            }
        }
        Self {
            wish,
            steps,
            end,
            say,
            used: 0,
        }
    }

    /// The steps for this wish, or None when it is another one.
    fn fits(&self, wish: &str) -> Option<Vec<Step>> {
        let w = clean(wish);
        let Some((a, b)) = self.wish.split_once(SLOT) else {
            return (w == self.wish).then(|| self.steps.clone());
        };
        let words = w.strip_prefix(a)?.strip_suffix(b)?;
        // "… and send it to her" is more than another word in its place
        let more = [" and ", " then ", ", ", ";", "\n"].iter().any(|x| words.contains(x));
        if words.trim().is_empty() || words.chars().count() > 100 || more || words.contains(SLOT) {
            return None;
        }
        // as the person wrote it, with its capitals
        let i = wish.to_lowercase().find(words);
        let own = i.and_then(|i| wish.get(i..i + words.len())).unwrap_or(words);
        Some(
            self.steps
                .iter()
                .cloned()
                .map(|mut s| {
                    if let Some(t) = s.text.take() {
                        let new = if s.act == Act::Open {
                            in_url(own)
                        } else {
                            own.to_owned()
                        };
                        s.text = Some(t.replacen(SLOT, &new, 1));
                    }
                    s
                })
                .collect(),
        )
    }
}

/// Kept on this PC, readable by this Windows user only: what was typed is in it.
pub struct Skills {
    path: PathBuf,
    all: Vec<Skill>,
}
impl Skills {
    pub fn load(path: PathBuf) -> Self {
        let all = read_file(&path).unwrap_or_default();
        Self { path, all }
    }
    fn save(&self) {
        write_file(&self.path, &self.all);
    }
    /// The exact one before one with a slot.
    pub fn find(&mut self, wish: &str) -> Option<(Skill, Vec<Step>)> {
        let mut hits: Vec<_> = self
            .all
            .iter()
            .enumerate()
            .filter_map(|(i, s)| Some((i, s.fits(wish)?)))
            .collect();
        hits.sort_by_key(|(i, _)| self.all[*i].wish.contains(SLOT));
        let (i, steps) = hits.into_iter().next()?;
        self.all[i].used += 1;
        Some((self.all[i].clone(), steps))
    }
    pub fn keep(&mut self, s: Skill) {
        self.all.retain(|o| o.wish != s.wish);
        self.all.push(s);
        if self.all.len() > MOST {
            // never the newest
            let last = self.all.len() - 1;
            if let Some(i) = (0..last).min_by_key(|i| self.all[*i].used) {
                self.all.remove(i);
            }
        }
        self.save();
    }
    /// None: all of them.
    pub fn forget(&mut self, wish: Option<&str>) {
        self.all.retain(|s| wish.is_some_and(|w| s.wish != w));
        self.save();
    }
    pub fn names(&self) -> Vec<String> {
        self.all.iter().rev().map(|s| s.wish.clone()).collect()
    }
}

pub fn read_file<T: serde::de::DeserializeOwned>(path: &std::path::Path) -> Option<T> {
    let b = std::fs::read(path).ok()?;
    serde_json::from_slice(&sealed(&b, false)?).ok()
}
/// Only this Windows user can read it again.
pub fn write_file<T: Serialize>(path: &std::path::Path, what: &T) {
    let Some(b) = serde_json::to_vec(what).ok().and_then(|b| sealed(&b, true)) else {
        return;
    };
    if let Some(d) = path.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let new = path.with_extension("new");
    if std::fs::write(&new, b).is_ok() {
        let _ = std::fs::rename(new, path);
    }
}

/// Windows' own protection for this user's data (DPAPI).
#[cfg(windows)]
fn sealed(b: &[u8], lock: bool) -> Option<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let from = CRYPT_INTEGER_BLOB {
        cbData: b.len().try_into().ok()?,
        pbData: b.as_ptr().cast_mut(),
    };
    let mut to = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if lock {
            CryptProtectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to).ok()?;
        } else {
            CryptUnprotectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to).ok()?;
        }
        let out = std::slice::from_raw_parts(to.pbData, to.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(to.pbData.cast())));
        Some(out)
    }
}
#[cfg(not(windows))]
fn sealed(_: &[u8], _: bool) -> Option<Vec<u8>> {
    None
}

#[cfg(test)]
mod tests {
    use super::super::eyes::tests::{control, scene};
    use super::*;

    fn open(t: &str) -> Step {
        Step::new(Act::Open).text(t)
    }

    #[test]
    fn a_step_is_kept_by_name_or_not_at_all() {
        let s = scene(
            "a.exe",
            "A",
            vec![
                control(1, "button", "Save"),
                control(2, "link", "More"),
                control(3, "link", "More"),
            ],
        );
        let mut by_id = Step::new(Act::Click);
        by_id.id = Some(1);
        let p = portable(&by_id, Some(&s.controls[0]), &s).unwrap();
        assert_eq!(
            (p.id, p.name.as_deref(), p.role.as_deref()),
            (None, Some("Save"), Some("button"))
        );
        assert!(portable(&by_id, Some(&s.controls[1]), &s).is_none(), "one of two");
        let mut point = Step::new(Act::Click);
        (point.x, point.y) = (Some(5), Some(5));
        assert!(portable(&point, None, &s).is_none());
        assert!(
            portable(&Step::new(Act::Run).text("git status"), None, &s).is_none(),
            "its output was the point"
        );
        assert!(portable(&Step::new(Act::Run).text("mkdir x"), None, &s).is_some());
    }

    #[test]
    fn the_words_searched_for_may_change() {
        let k = Skill::new(
            "Search YouTube for lofi beats",
            vec![open("https://www.youtube.com/results?search_query=lofi+beats")],
            "chrome.exe".into(),
            String::new(),
        );
        assert_eq!(k.wish, "search youtube for {}");
        let to = |w: &str| k.fits(w).map(|s| s[0].text.clone().unwrap());
        assert_eq!(
            to("search youtube for Tum Hi Ho & more").as_deref(),
            Some("https://www.youtube.com/results?search_query=Tum+Hi+Ho+%26+more")
        );
        for other in [
            "search youtube for cats and send it to Ravi",
            "search youtube for ",
            "search google for cats",
            "now search youtube for cats",
        ] {
            assert_eq!(to(other), None, "{other}");
        }
    }

    #[test]
    fn a_part_of_what_was_written_is_not_a_slot() {
        let k = Skill::new(
            "write a poem about rain in the editor",
            vec![Step::new(Act::Type).text("Rain falls softly")],
            "a.exe".into(),
            String::new(),
        );
        assert_eq!(k.wish, "write a poem about rain in the editor");
        assert!(k.fits("write a poem about snow in the editor").is_none());
        assert!(k.fits("Write a poem about rain in the editor.").is_some());
    }

    #[cfg(windows)]
    #[test]
    fn kept_unreadable_on_the_disk_and_forgotten_on_request() {
        let path = std::env::temp_dir().join(format!("orvyn-skills-{}.bin", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let mut s = Skills::load(path.clone());
        s.keep(Skill::new(
            "play my focus list",
            vec![open("Spotify")],
            "x".into(),
            String::new(),
        ));
        s.keep(Skill::new(
            "open the plan",
            vec![open("C:\\plan.txt")],
            "x".into(),
            String::new(),
        ));
        assert!(!String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains("Spotify"));
        let mut s = Skills::load(path.clone());
        assert_eq!(s.names(), ["open the plan", "play my focus list"]);
        assert!(s.find("Open the plan").is_some());
        s.forget(Some("open the plan"));
        assert!(s.find("open the plan").is_none());
        s.forget(None);
        assert!(Skills::load(path.clone()).names().is_empty());
        let _ = std::fs::remove_file(path);
    }
}
