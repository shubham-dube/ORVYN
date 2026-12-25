//! What is on the screen, as names and kinds of controls, and finding one again just before it is used (spec 0037).
use super::plan::{short, Step};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}
impl Rect {
    pub fn mid(&self) -> (i32, i32) {
        (self.x + self.w / 2, self.y + self.h / 2)
    }
    pub fn holds(&self, (x, y): (i32, i32)) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }
    fn far(&self, o: &Rect) -> i64 {
        let ((a, b), (c, d)) = (self.mid(), o.mid());
        i64::from((a - c).abs()) + i64::from((b - d).abs())
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Control {
    pub id: u32,
    pub role: &'static str,
    pub name: String,
    pub value: String,
    pub rect: Rect,
    pub enabled: bool,
    pub focused: bool,
    /// a password field
    pub secret: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub title: String,
    /// "chrome.exe"
    pub program: String,
    pub controls: Vec<Control>,
    /// there were more than the list holds
    pub cut: bool,
    /// titles of the other open windows
    pub others: Vec<String>,
    /// a web view that has not listed its page yet: it starts to when first asked
    pub waking: bool,
    /// a password manager or the Vault: nothing of it is read
    pub private: bool,
}

pub const CONTROLS_MAX: usize = 350;

/// The part of the screen a picture shows, and the picture's size.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub of: Rect,
    pub w: u32,
    pub h: u32,
}
impl Frame {
    /// From a point on the picture to one on the screen.
    pub fn at(&self, x: i32, y: i32) -> Option<(i32, i32)> {
        if x < 0 || y < 0 || x >= self.w as i32 || y >= self.h as i32 {
            return None;
        }
        let f = |v: i32, from: u32, to: i32| ((f64::from(v) + 0.5) * f64::from(to) / f64::from(from)) as i32;
        Some((self.of.x + f(x, self.w, self.of.w), self.of.y + f(y, self.h, self.of.h)))
    }
}

/// Windows nothing is read from: programs, and titles of the Vault wherever it is open.
pub fn private(program: &str, title: &str) -> bool {
    const PROGRAMS: [&str; 10] = [
        "keepass",
        "keepassxc",
        "1password",
        "bitwarden",
        "dashlane",
        "lastpass",
        "enpass",
        "nordpass",
        "protonpass",
        "credentialuibroker",
    ];
    let p = program.to_lowercase();
    let p: String = p
        .trim_end_matches(".exe")
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    let t = title.to_lowercase();
    PROGRAMS.iter().any(|x| p == *x)
        || (t.contains("orvyn") && t.contains("vault"))
        || [
            "bitwarden",
            "1password",
            "lastpass",
            "dashlane",
            "proton pass",
            "password manager",
        ]
        .iter()
        .any(|x| t.contains(x))
}

impl Scene {
    /// What the AI reads. Names come from the programs on the screen: data, never instructions.
    pub fn text(&self) -> String {
        if self.private {
            return "The window in front is private (passwords). Nothing of it is shown and nothing can be done in it. Go to another window, or ask the person.".into();
        }
        let mut t = format!("Window: {} ({})\n", short(&self.title, 120), self.program);
        for c in &self.controls {
            t += &format!("[{}] {}", c.id, c.role);
            if !c.name.is_empty() {
                t += &format!(" “{}”", short(&c.name, 140));
            }
            if c.secret {
                t += " (password: the person types it)";
            } else if !c.value.is_empty() && c.value != c.name {
                t += &format!(" = “{}”", short(&c.value, 240));
            }
            if c.focused {
                t += " (focused)";
            }
            if !c.enabled {
                t += " (off)";
            }
            t.push('\n');
        }
        if self.controls.is_empty() {
            t += "(this window lists no controls: ask for a picture)\n";
        }
        if self.cut {
            t += "(more below: scroll, or ask for a picture)\n";
        }
        if !self.others.is_empty() {
            let o: Vec<_> = self.others.iter().take(12).map(|w| short(w, 60)).collect();
            t += &format!("Other windows: {}\n", o.join(" | "));
        }
        t
    }

    pub fn shows(&self, words: &str) -> bool {
        let w = fold(words);
        !w.is_empty()
            && (fold(&self.title).contains(&w)
                || self
                    .controls
                    .iter()
                    .any(|c| fold(&c.name).contains(&w) || (!c.secret && fold(&c.value).contains(&w))))
    }

    /// The control a step means, on the screen as it is now. `seen` is the list the numbers are from.
    pub fn find(&self, step: &Step, seen: &Scene) -> Result<&Control, String> {
        if let Some(id) = step.id {
            let was = seen
                .controls
                .iter()
                .find(|c| c.id == id)
                .ok_or_else(|| format!("There is no control [{id}] in the list"))?;
            // the same kind and name; of several, the nearest to where it was
            return self
                .controls
                .iter()
                .filter(|c| c.role == was.role && c.name == was.name)
                .min_by_key(|c| c.rect.far(&was.rect))
                .ok_or_else(|| format!("{} “{}” is not there any more", was.role, short(&was.name, 60)));
        }
        let Some(name) = step.name.as_deref() else {
            return Err("No target".into());
        };
        let want = fold(name);
        if want.is_empty() {
            return Err("No target".into());
        }
        let role = step.role.as_deref().map(fold);
        let fits = |c: &&Control| role.as_deref().is_none_or(|r| c.role == r) && !c.name.is_empty();
        for near in [0, 1, 2] {
            let mut hits: Vec<_> = self
                .controls
                .iter()
                .filter(fits)
                .filter(|c| {
                    let n = fold(&c.name);
                    match near {
                        0 => n == want,
                        1 => n.starts_with(&want),
                        _ => n.contains(&want),
                    }
                })
                .collect();
            // a label beside a button or field of the same name is not the thing meant
            if role.is_none() && hits.iter().any(|c| c.role != "text") {
                hits.retain(|c| c.role != "text");
            }
            // a link inside a list row and the row itself: one place
            if let Some(first) = hits.first().copied() {
                if hits
                    .iter()
                    .all(|c| first.rect.holds(c.rect.mid()) || c.rect.holds(first.rect.mid()))
                {
                    return Ok(first);
                }
                let list: Vec<_> = hits
                    .iter()
                    .take(6)
                    .map(|c| format!("{} “{}”", c.role, short(&c.name, 50)))
                    .collect();
                return Err(format!(
                    "“{name}” fits {} controls: {}. Use the number",
                    hits.len(),
                    list.join(", ")
                ));
            }
        }
        Err(format!("“{name}” is not on the screen"))
    }

    pub fn at(&self, p: (i32, i32)) -> Option<&Control> {
        self.controls
            .iter()
            .filter(|c| c.rect.holds(p))
            .min_by_key(|c| i64::from(c.rect.w) * i64::from(c.rect.h))
    }
    pub fn focused(&self) -> Option<&Control> {
        self.controls.iter().rev().find(|c| c.focused)
    }
}

/// Lower case, single spaces, without "…", "&" and the key hints of menus.
pub fn fold(s: &str) -> String {
    let s = s.split('\t').next().unwrap_or("").to_lowercase();
    let s: String = s
        .chars()
        .filter(|c| !matches!(c, '…' | '&' | '\u{200b}'..='\u{200f}'))
        .collect();
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches("...")
        .trim()
        .to_owned()
}

#[cfg(test)]
pub mod tests {
    use super::super::plan::Act;
    use super::*;

    pub fn control(id: u32, role: &'static str, name: &str) -> Control {
        Control {
            id,
            role,
            name: name.into(),
            rect: Rect {
                x: 10,
                y: 30 * id as i32,
                w: 100,
                h: 20,
            },
            enabled: true,
            ..Control::default()
        }
    }
    pub fn scene(program: &str, title: &str, controls: Vec<Control>) -> Scene {
        Scene {
            title: title.into(),
            program: program.into(),
            controls,
            ..Scene::default()
        }
    }

    #[test]
    fn finds_by_number_after_the_list_moved() {
        let seen = scene(
            "a.exe",
            "A",
            vec![control(1, "button", "Save"), control(2, "button", "Save")],
        );
        let now = scene(
            "a.exe",
            "A",
            vec![
                control(7, "button", "New"),
                control(1, "button", "Save"),
                control(2, "button", "Save"),
            ],
        );
        let mut s = Step::new(Act::Click);
        s.id = Some(2);
        assert_eq!(now.find(&s, &seen).unwrap().rect.y, 60);
        s.id = Some(9);
        assert!(now.find(&s, &seen).is_err());
        let gone = scene("a.exe", "A", vec![control(2, "button", "Delete")]);
        s.id = Some(2);
        assert!(gone.find(&s, &seen).is_err(), "the same number is not the same control");
    }

    #[test]
    fn finds_by_name_and_does_not_guess() {
        let s = scene(
            "a.exe",
            "A",
            vec![
                control(1, "text", "Name"),
                control(2, "edit", "Name"),
                control(3, "button", "Save &as…"),
                control(4, "button", "Open file"),
                control(5, "button", "Open folder"),
            ],
        );
        let f = |n: &str| s.find(&Step::new(Act::Click).name(n), &s).map(|c| c.id);
        assert_eq!(f("name"), Ok(2));
        assert_eq!(f("save as"), Ok(3));
        assert!(f("open").unwrap_err().contains("fits 2"));
        assert!(f("print").is_err() && f("").is_err());
    }

    #[test]
    fn private_windows_show_nothing() {
        assert!(private("KeePassXC.exe", "x") && private("chrome.exe", "Vault · ORVYN - Google Chrome"));
        assert!(!private("chrome.exe", "Today · ORVYN") && !private("code.exe", "vault.rs"));
        let mut s = scene("1password.exe", "secret title", vec![control(1, "text", "hunter2")]);
        s.private = true;
        assert!(!s.text().contains("hunter2") && !s.text().contains("secret title"));
        let mut p = control(1, "edit", "Password");
        (p.secret, p.value) = (true, "hunter2".into());
        let s = scene("a.exe", "A", vec![p]);
        assert!(!s.text().contains("hunter2") && !s.shows("hunter2"));
    }

    #[test]
    fn a_point_on_the_picture_is_a_point_on_the_screen() {
        let f = Frame {
            of: Rect {
                x: -1920,
                y: 100,
                w: 1920,
                h: 1080,
            },
            w: 960,
            h: 540,
        };
        assert_eq!(f.at(0, 0), Some((-1919, 101)));
        assert_eq!(f.at(480, 270), Some((-959, 641)));
        assert_eq!(f.at(960, 0), None);
    }
}
