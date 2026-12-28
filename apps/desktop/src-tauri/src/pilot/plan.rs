//! What the AI may ask for: a batch of steps, and what should happen after them (spec 0039).
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const STEPS_MAX: usize = 25;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Act {
    Open,
    Focus,
    Click,
    RightClick,
    DoubleClick,
    Hover,
    Drag,
    Type,
    Key,
    Scroll,
    Wait,
    Run,
    /// the sound, 0 to 100; only from a reflex
    Volume,
    /// a window, as its own cross does it: the program can still offer to save
    Close,
    /// at a time, or once something is so
    Later,
    /// a coding agent in a terminal
    Code,
}

/// What a step would do that needs a person's yes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Risk {
    Pay,
    Send,
    Delete,
    Install,
    Security,
    /// a command that is not known to be harmless
    Command,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub act: Act,
    /// a control's number in the last list the AI saw
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// a point on the last picture
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_x: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_y: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub clear: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub enter: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub times: Option<u8>,
    /// must be on the screen after this step
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk: Option<Risk>,
    /// later: a time, as `later::read` knows it
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    /// later: a command that only looks, and prints True once it is so
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<String>,
    /// code: where
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

impl Step {
    pub fn new(act: Act) -> Self {
        Self {
            act,
            id: None,
            name: None,
            role: None,
            x: None,
            y: None,
            to_x: None,
            to_y: None,
            text: None,
            clear: false,
            enter: false,
            times: None,
            until: None,
            risk: None,
            at: None,
            when: None,
            folder: None,
        }
    }
    pub fn text(mut self, t: impl Into<String>) -> Self {
        self.text = Some(t.into());
        self
    }
    pub fn name(mut self, n: impl Into<String>) -> Self {
        self.name = Some(n.into());
        self
    }
    pub fn has_target(&self) -> bool {
        self.id.is_some() || self.name.is_some() || (self.x.is_some() && self.y.is_some())
    }
    /// In words, for the person. What is typed is shown short.
    pub fn say(&self, target: Option<&str>) -> String {
        let t = short(self.text.as_deref().unwrap_or(""), 60);
        let at = target
            .or(self.name.as_deref())
            .map(|n| format!("“{}”", short(n, 60)))
            .unwrap_or_else(|| "a point on the screen".into());
        match self.act {
            Act::Open => format!("Open {t}"),
            Act::Focus => format!("Go to the window “{t}”"),
            Act::Click => format!("Click {at}"),
            Act::RightClick => format!("Right-click {at}"),
            Act::DoubleClick => format!("Double-click {at}"),
            Act::Hover => format!("Point at {at}"),
            Act::Drag => format!("Drag {at}"),
            Act::Type => format!("Type “{t}”{}", if self.enter { " and press Enter" } else { "" }),
            Act::Key => format!("Press {t}"),
            Act::Scroll => format!("Scroll {}", if t.is_empty() { "down" } else { &t }),
            Act::Wait => format!("Wait for “{}”", short(self.until.as_deref().unwrap_or(&t), 60)),
            Act::Run => format!("Run {}", short(self.text.as_deref().unwrap_or(""), 300)),
            Act::Close => format!("Close “{t}”"),
            Act::Volume => format!("Volume {t}"),
            Act::Later => {
                let when = match (&self.at, &self.when) {
                    (Some(at), _) => short(at, 60),
                    (_, Some(w)) => format!("once this is true: {}", short(w, 200)),
                    _ => String::new(),
                };
                let what = short(self.text.as_deref().unwrap_or(""), 500);
                if what.is_empty() {
                    format!("Tell you {when}")
                } else {
                    format!("Later, {when}, do “{what}”")
                }
            }
            Act::Code => format!(
                "Let Claude Code work in {}: {}",
                self.folder.as_deref().unwrap_or("?"),
                short(self.text.as_deref().unwrap_or(""), 1000)
            ),
        }
    }
}

pub fn short(s: &str, max: usize) -> String {
    let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max {
        one
    } else {
        one.chars().take(max - 1).chain(['…']).collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Then {
    /// show the controls again
    #[default]
    Look,
    /// and a picture of the window
    Picture,
    /// the wish is done, if every step worked
    Done,
    /// a question for the person, in `say`
    Ask,
    /// it can't be done; why, in `say`
    Give,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Move {
    #[serde(default)]
    pub steps: Vec<Step>,
    #[serde(default)]
    pub then: Then,
    #[serde(default)]
    pub say: String,
    /// the same steps would do for the same words another day
    #[serde(default)]
    pub again: bool,
}

impl Move {
    /// From a tool call's input, or from text that should be this JSON.
    pub fn read(v: Value) -> Result<Self, String> {
        let m: Move = serde_json::from_value(v).map_err(|e| format!("That was not a valid answer: {e}"))?;
        if m.steps.len() > STEPS_MAX {
            return Err(format!("At most {STEPS_MAX} steps at a time"));
        }
        if m.steps.is_empty() && matches!(m.then, Then::Ask | Then::Give) && m.say.trim().is_empty() {
            return Err("say is empty".into());
        }
        Ok(m)
    }
    pub fn read_text(t: &str) -> Result<Self, String> {
        let (Some(a), Some(b)) = (t.find('{'), t.rfind('}')) else {
            return Err("Answer with the JSON object only".into());
        };
        if b < a {
            return Err("Answer with the JSON object only".into());
        }
        Self::read(serde_json::from_str(&t[a..=b]).map_err(|e| format!("That was not valid JSON: {e}"))?)
    }
}

/// The shape of a `Move`, for every provider.
pub fn schema() -> Value {
    let s = |d: &str| json!({ "type": "string", "description": d });
    let n = |d: &str| json!({ "type": "integer", "description": d });
    let b = |d: &str| json!({ "type": "boolean", "description": d });
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["steps", "then", "say"],
        "properties": {
            "steps": {
                "type": "array",
                "description": "Done in order, at once. The first that fails stops the rest.",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["act"],
                    "properties": {
                        "act": { "type": "string", "enum": ["open", "focus", "click", "right_click", "double_click", "hover", "drag", "type", "key", "scroll", "wait", "run", "close", "later", "code"] },
                        "id": n("The control's number in the newest list. Only for what is in that list"),
                        "name": s("The control's name, for one that will appear only after an earlier step"),
                        "role": s("Its kind, when several share the name: button, link, edit, tab…"),
                        "x": n("A point on the newest picture, only when no control in the list fits"),
                        "y": n("See x"),
                        "to_x": n("Where a drag ends"),
                        "to_y": n("Where a drag ends"),
                        "text": s("open: an app's name, a web address or a path. focus and close: part of a window's title. type: the text. key: like ctrl+s, enter, alt+tab. scroll: up or down. run: one PowerShell line. later: what to do then, in the person's words; leave it out to only tell them. code: the whole job, for a coding agent that knows nothing of this talk"),
                        "clear": b("type: replace what is in the field"),
                        "enter": b("type: press Enter after it"),
                        "times": n("key and scroll: how many times"),
                        "until": s("Words that must be on the screen after this step; it waits for them. Use it when the next step needs a new page or window"),
                        "at": s("later: a time, exactly like: in 20 minutes, at 9pm, tomorrow at 7:30, on friday at 10am, every day at 9:00, every weekday at 18:00, every monday and friday at 10am, every 2 hours"),
                        "when": s("later: instead of at, one PowerShell line that only reads and prints True once it is so. It is run every 20 seconds, for a day at most"),
                        "folder": s("code: the project's folder, the full path"),
                        "risk": { "type": "string", "enum": ["pay", "send", "delete", "install", "security"], "description": "Set it when the step does one of these; the person is asked first" }
                    }
                }
            },
            "then": { "type": "string", "enum": ["look", "picture", "done", "ask", "give"], "description": "After the steps. look: see the controls. picture: and a picture. done: the wish is fulfilled if the steps work. ask: say is a question for the person. give: it can't be done, say why" },
            "again": b("With done: true when the very same steps would fulfil the very same words on another day, and say holds nothing you read on the screen or in an output. They are then done again without you"),
            "say": s("done: the answer or result in one or two plain sentences. ask: the question. Otherwise empty")
        }
    })
}

/// `Start-Process notepad` and nothing more is that app opened.
pub fn opens(step: &Step) -> Option<Step> {
    if step.act != Act::Run {
        return None;
    }
    let line = step.text.as_deref()?.trim().trim_end_matches(';');
    let what = match line.split_once(' ') {
        Some((head, what)) if ["start-process", "start", "saps"].contains(&head.to_lowercase().as_str()) => what,
        None if super::reflex::short(line.to_lowercase().trim_end_matches(".exe")).is_some() => line,
        _ => return None,
    };
    let what = what.trim().trim_matches(['"', '\'']);
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '.' | '_');
    (!what.is_empty() && (what.chars().all(plain) || settings_page(what))).then(|| Step {
        act: Act::Open,
        text: Some(what.to_owned()),
        ..step.clone()
    })
}

/// "Tell me when …": an AI may write down the whole wish as what to do then. Telling is all that is meant.
pub fn only_tells(step: &Step) -> Option<Step> {
    let t = super::eyes::fold(step.text.as_deref()?);
    let tells = [
        "tell me",
        "let me know",
        "notify me",
        "inform me",
        "tell the person",
        "tell them",
    ];
    (step.act == Act::Later && step.when.is_some() && tells.iter().any(|x| t.starts_with(x)) && !t.contains(" and "))
        .then(|| Step {
            text: None,
            ..step.clone()
        })
}

/// A page of Windows' own Settings, such as `ms-settings:display`: opening one changes nothing.
pub fn settings_page(what: &str) -> bool {
    what.strip_prefix("ms-settings:")
        .is_some_and(|p| p.chars().all(|c| c.is_ascii_lowercase() || c == '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_answer_and_refuses_nonsense() {
        let m = Move::read_text(
            "```json\n{\"steps\":[{\"act\":\"click\",\"id\":3},{\"act\":\"type\",\"text\":\"hi\",\"enter\":true}],\"then\":\"done\",\"say\":\"ok\"}\n```",
        )
        .unwrap();
        assert_eq!((m.steps.len(), m.then), (2, Then::Done));
        assert!(m.steps[1].enter);
        for bad in ["", "}{", "{\"steps\":[{\"act\":\"format\"}]}", "{\"then\":\"ask\"}"] {
            assert!(Move::read_text(bad).is_err(), "{bad}");
        }
        let many = json!({ "steps": vec![json!({ "act": "wait" }); STEPS_MAX + 1] });
        assert!(Move::read(many).is_err());
    }

    #[test]
    fn says_steps_in_words() {
        assert_eq!(Step::new(Act::Click).name("Save").say(None), "Click “Save”");
        assert_eq!(short(&"a".repeat(80), 60).chars().count(), 60);
    }
}
