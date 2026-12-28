//! Pilot (spec 0039, ADR-0036): I say what I want, and this PC does it. A wish either needs no AI (`reflex`) or goes to a
//! model, which answers with a batch of steps. Each step is checked here against the real screen just before it is done.
pub mod eyes;
pub mod guard;
pub mod later;
mod looks;
pub mod minds;
pub mod plan;
pub mod purse;
pub mod reflex;
pub mod skills;
#[cfg(windows)]
pub mod win;

use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::pc::deck::Input;
use eyes::{Control, Frame, Scene};
use minds::{Brain, Lost, Minds, Provider, Tier, Told};
use plan::{Act, Move, Risk, Step, Then};
use purse::Purse;
use skills::{Skill, Skills};

/// The PC as Pilot uses it; another one in tests.
pub trait World: Send + Sync {
    fn look(&self) -> Result<Scene, String>;
    /// the window in front, as a JPEG
    fn picture(&self) -> Result<(Vec<u8>, Frame), String>;
    /// a pixel as a part (0..1) of all screens
    fn part(&self, at: (i32, i32)) -> (f64, f64);
    fn input(&self, i: &Input) -> Result<(), String>;
    fn apps(&self) -> Vec<String>;
    /// an app's name, a web address, or a path
    fn open(&self, what: &str, stopped: &dyn Fn() -> bool) -> Result<(), String>;
    fn focus(&self, title: &str) -> Result<(), String>;
    fn run(&self, line: &str, stopped: &dyn Fn() -> bool) -> Result<String, String>;
    fn volume(&self, to: u8) -> Result<(), String>;
    /// how long nobody has touched this PC; None while it is locked
    fn quiet(&self) -> Option<Duration> {
        Some(Duration::MAX)
    }
    /// While this lives, a real mouse or key (not Pilot's own) is told to `ctl`.
    fn watch(&self, ctl: Arc<Ctl>) -> Box<dyn std::any::Any>;
}

const TURNS_MAX: usize = 40;
const TARGET_WAIT: Duration = Duration::from_secs(5);
const UNTIL_WAIT: Duration = Duration::from_secs(12);
const ANSWER_WAIT: Duration = Duration::from_secs(15 * 60);
/// after Start or Continue my hand is still on the mouse
const GRACE: Duration = Duration::from_millis(1500);
/// who asks when it is the one at this PC
pub const HERE: &str = "Here";
const NO_PICTURE: &str = "A point needs a picture of this window. It follows now";
const OLD_PICTURE: &str = "The window changed since the picture. A new one follows now";
const WISH_MAX: usize = 4000;

#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    Yes,
    No,
    Text(String),
}

#[derive(Default)]
struct Now {
    stop: bool,
    paused: bool,
    waiting: bool,
    answer: Option<Answer>,
    grace: Option<Instant>,
}

/// Stop, pause and answers, from any thread.
#[derive(Default)]
pub struct Ctl {
    now: Mutex<Now>,
    wake: Condvar,
}

impl Ctl {
    pub fn stop(&self) {
        self.now.lock().unwrap().stop = true;
        self.wake.notify_all();
    }
    pub fn stopped(&self) -> bool {
        self.now.lock().unwrap().stop
    }
    /// A real mouse or key at the PC. Esc ends it, anything else pauses it.
    pub fn touched(&self, esc: bool) {
        let mut n = self.now.lock().unwrap();
        if esc {
            n.stop = true;
        } else if !n.waiting && n.grace.is_none_or(|g| g.elapsed() > GRACE) {
            n.paused = true;
        }
        drop(n);
        self.wake.notify_all();
    }
    fn go_on(&self) {
        let mut n = self.now.lock().unwrap();
        n.paused = false;
        n.grace = Some(Instant::now());
        drop(n);
        self.wake.notify_all();
    }
    fn answer(&self, a: Answer) -> bool {
        let mut n = self.now.lock().unwrap();
        if !n.waiting {
            return false;
        }
        n.answer = Some(a);
        n.grace = Some(Instant::now());
        drop(n);
        self.wake.notify_all();
        true
    }
    fn paused(&self) -> bool {
        self.now.lock().unwrap().paused
    }
    /// None: stopped, or nobody answered.
    fn ask(&self) -> Option<Answer> {
        let mut n = self.now.lock().unwrap();
        (n.waiting, n.answer) = (true, None);
        let until = Instant::now() + ANSWER_WAIT;
        while !n.stop && n.answer.is_none() && Instant::now() < until {
            n = self.wake.wait_timeout(n, Duration::from_millis(500)).unwrap().0;
        }
        n.waiting = false;
        if n.stop {
            None
        } else {
            n.answer.take()
        }
    }
    /// Until continued. False: stopped.
    fn hold(&self) -> bool {
        let mut n = self.now.lock().unwrap();
        while n.paused && !n.stop {
            n = self.wake.wait_timeout(n, Duration::from_millis(500)).unwrap().0;
        }
        !n.stop
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    #[default]
    Idle,
    Thinking,
    Working,
    Paused,
    /// waits for a yes or no
    Allow,
    /// waits for words
    Asking,
    Done,
    Failed,
    Stopped,
}
impl Status {
    pub fn busy(self) -> bool {
        !matches!(self, Status::Idle | Status::Done | Status::Failed | Status::Stopped)
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Did {
    pub text: String,
    /// None while it is being done
    pub ok: Option<bool>,
    /// where on all screens together: x, y, width, height, 0..1; drawn over the live screen
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<[f64; 4]>,
}

/// What the PC's own window, the phone and the web show.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct View {
    pub status: Status,
    pub wish: String,
    pub steps: Vec<Did>,
    /// the question, the result, or what went wrong
    pub say: String,
    pub risk: Option<Risk>,
    /// dollars today, and the most a day
    pub spent: f64,
    pub cap: f64,
    /// which AI has a key
    pub keys: Vec<Provider>,
    /// the AI that works on it
    pub by: String,
    /// done as it was done before, without an AI: `wrong` forgets that and lets the AI do it
    pub skill: bool,
    /// what waits for its time
    pub later: Vec<later::Shown>,
}
const SHOWN: usize = 60;

enum Fail {
    Stopped,
    /// what the AI is told
    Because(String),
}
type Out<T> = Result<T, Fail>;
/// the screen now, the control meant, and the pixel to hit
type Aim = (Scene, Option<Control>, Option<(i32, i32)>);
fn because<T>(e: impl Into<String>) -> Out<T> {
    Err(Fail::Because(e.into()))
}

#[derive(Debug, PartialEq)]
enum End {
    Done(String),
    Failed(String),
    Stopped,
}

/// Hands job links to Apply; what came of it, in words.
pub type ToApply = Box<dyn Fn(&str) -> Result<String, String> + Send + Sync>;

/// Starts a coding agent on a job in a folder; what came of it, in words.
pub type ToCode = Box<dyn Fn(&str, &std::path::Path) -> Result<String, String> + Send + Sync>;

/// What I hear about when I am not looking. Never what the task was: this goes through the server.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum News {
    /// what I waited for is so
    Now,
    Done,
    Failed,
    /// it waits for my yes or my words
    Asks,
    /// the PC was off or locked at that time
    Missed,
}
/// a task from afar that took this long is worth telling about
const LONG: Duration = Duration::from_secs(60);

pub struct Pilot {
    later: Mutex<later::List>,
    code: std::sync::OnceLock<ToCode>,
    tell: std::sync::OnceLock<Box<dyn Fn(News) + Send + Sync>>,
    /// since when, and whether I should hear about it however short it is
    far: Mutex<Option<(Instant, bool)>>,
    apply: std::sync::OnceLock<ToApply>,
    world: Arc<dyn World>,
    minds: Arc<dyn Minds>,
    purse: Mutex<Purse>,
    skills: Mutex<Skills>,
    view: Mutex<View>,
    ctl: Mutex<Arc<Ctl>>,
    changed: Box<dyn Fn() + Send + Sync>,
    log: Box<dyn Fn(&str) + Send + Sync>,
}

/// What a task has done so far, for the next step and for the next AI.
#[derive(Default)]
struct Task {
    wish: String,
    seen: Scene,
    frame: Option<(Frame, String)>,
    /// into the line that Enter would send
    typed: String,
    /// all it wrote in this task: that much is its own to replace
    wrote: String,
    done: Vec<String>,
    /// the steps that worked, as they can be done another day; None once one of them can't be
    kept: Option<Vec<Step>>,
    /// the AI said they would do again
    again: bool,
    /// all the AI was shown or told
    shown: String,
    /// the browser tab in front is one it opened itself
    own_tab: bool,
    /// it was told once that the password is missing
    asked_in: bool,
    /// it was asked once to look before it names a number
    checked: bool,
}

impl Pilot {
    pub fn new(
        world: Arc<dyn World>,
        minds: Arc<dyn Minds>,
        purse: Purse,
        skills: Skills,
        later: later::List,
        changed: Box<dyn Fn() + Send + Sync>,
        log: Box<dyn Fn(&str) + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            later: Mutex::new(later),
            code: std::sync::OnceLock::new(),
            tell: std::sync::OnceLock::new(),
            far: Mutex::default(),
            apply: std::sync::OnceLock::new(),
            world,
            minds,
            purse: Mutex::new(purse),
            skills: Mutex::new(skills),
            view: Mutex::default(),
            ctl: Mutex::default(),
            changed,
            log,
        })
    }

    pub fn view(&self) -> View {
        let mut v = self.view.lock().unwrap().clone();
        let mut p = self.purse.lock().unwrap();
        (v.spent, v.cap, v.keys) = (p.today(), p.cap(), self.minds.keys());
        v.later = self.later.lock().unwrap().shown(chrono::Local::now());
        v
    }
    pub fn set_cap(&self, usd: f64) -> Result<(), String> {
        let r = self.purse.lock().unwrap().set_cap(usd);
        (self.changed)();
        r
    }
    pub fn told(&self) {
        (self.changed)();
    }

    fn show(&self, f: impl FnOnce(&mut View)) {
        f(&mut self.view.lock().unwrap());
        (self.changed)();
    }
    fn status(&self, s: Status) {
        self.show(|v| v.status = s);
    }

    // ------------------------------------------------------------ from the person

    /// Its memory of this task was wrong: forgotten, and an AI does it.
    pub fn wrong(self: &Arc<Self>, who: &str) -> Result<(), String> {
        let v = self.view.lock().unwrap().clone();
        if v.status.busy() || !v.skill {
            return Err("Nothing to take back".into());
        }
        let mut s = self.skills.lock().unwrap();
        while let Some((k, _)) = s.find(&v.wish) {
            s.forget(Some(&k.wish));
        }
        drop(s);
        self.start(&v.wish, who)
    }
    pub fn set_apply(&self, f: ToApply) {
        let _ = self.apply.set(f);
    }
    pub fn set_code(&self, f: ToCode) {
        let _ = self.code.set(f);
    }
    pub fn set_tell(&self, f: Box<dyn Fn(News) + Send + Sync>) {
        let _ = self.tell.set(f);
    }
    fn tell(&self, n: News) {
        if let Some(f) = self.tell.get() {
            f(n);
        }
    }
    /// Only for a task whose person may be elsewhere.
    fn news(&self, n: News) {
        let far = *self.far.lock().unwrap();
        if far.is_some_and(|(since, always)| always || since.elapsed() > LONG) {
            self.tell(n);
        }
    }
    /// Waits for a yes, a no or words, and says so where I am.
    fn ask(&self, ctl: &Ctl) -> Option<Answer> {
        self.news(News::Asks);
        ctl.ask()
    }

    // ------------------------------------------------------------ later

    /// Something is no longer to be done later.
    pub fn drop_later(&self, id: &str) -> Result<(), String> {
        if !self.later.lock().unwrap().remove(id) {
            return Err("That is not waiting any more".into());
        }
        (self.changed)();
        Ok(())
    }
    /// Signed out: nothing goes on for the one who left.
    pub fn leave(&self) {
        self.stop();
        self.later.lock().unwrap().clear();
        (self.changed)();
    }
    fn put_off(
        &self,
        wish: &str,
        at: chrono::DateTime<chrono::Local>,
        every: later::Every,
        when: Option<String>,
    ) -> Result<String, String> {
        let now = chrono::Local::now();
        let said = match &when {
            Some(_) if wish.is_empty() => "I’ll tell you when it is so.".to_owned(),
            Some(_) => "I’ll do it once that is so.".into(),
            None if wish.is_empty() => format!("I’ll tell you {}.", later::words(at.timestamp_millis(), every, now)),
            None => format!("I’ll do that {}.", later::words(at.timestamp_millis(), every, now)),
        };
        self.later.lock().unwrap().add(later::Later {
            id: uuid::Uuid::now_v7().to_string(),
            wish: wish.to_owned(),
            at: at.timestamp_millis(),
            every,
            when,
            since: now.timestamp_millis(),
        })?;
        (self.log)("Pilot: put something off");
        Ok(said)
    }
    /// Every few seconds: does what is due, one thing at a time.
    pub fn tick(self: &Arc<Self>, now: chrono::DateTime<chrono::Local>) {
        let ms = now.timestamp_millis();
        let due = self.later.lock().unwrap().due(ms);
        for l in due {
            if let Some(line) = &l.when {
                // read again each time: the rule may be stricter than on the day it was taken
                let so = guard::harmless(line)
                    && self.world.run(line, &|| false).is_ok_and(|o| {
                        o.trim()
                            .lines()
                            .last()
                            .is_some_and(|l| l.trim().eq_ignore_ascii_case("true"))
                    });
                if !so {
                    if ms - l.since > later::LOOK_FOR {
                        self.later.lock().unwrap().remove(&l.id);
                        self.tell(News::Failed);
                        (self.changed)();
                    } else {
                        self.later.lock().unwrap().again(&l.id, ms + later::LOOK_EVERY);
                    }
                    continue;
                }
            }
            if l.wish.is_empty() {
                self.later.lock().unwrap().passed(&l.id, now);
                self.tell(News::Now);
                (self.changed)();
                continue;
            }
            let quiet = self.world.quiet();
            let late = ms - l.at;
            // in the middle of a word is no moment to take the keyboard; after two minutes it is done all the same
            let soon = quiet.is_some_and(|q| q >= Duration::from_secs(4) || late > 120_000);
            if soon && !self.view.lock().unwrap().status.busy() {
                self.later.lock().unwrap().passed(&l.id, now);
                if let Err(e) = self.begin(&l.wish, "Planned", true) {
                    (self.log)(&format!("Pilot: a planned task could not start: {e}"));
                    self.tell(News::Failed);
                }
                return;
            }
            if late > later::LATE {
                self.later.lock().unwrap().passed(&l.id, now);
                (self.log)("Pilot: a planned task was missed");
                self.tell(News::Missed);
                (self.changed)();
            }
        }
    }

    pub fn learned(&self) -> Vec<String> {
        self.skills.lock().unwrap().names()
    }
    pub fn forget(&self, wish: Option<&str>) {
        self.skills.lock().unwrap().forget(wish);
    }

    pub fn start(self: &Arc<Self>, wish: &str, who: &str) -> Result<(), String> {
        self.begin(wish, who, false)
    }
    fn begin(self: &Arc<Self>, wish: &str, who: &str, planned: bool) -> Result<(), String> {
        let wish = wish.trim().to_owned();
        if wish.is_empty() {
            return Err("Say what to do".into());
        }
        if wish.chars().count() > WISH_MAX {
            return Err("That is too long".into());
        }
        let ctl = Arc::new(Ctl::default());
        {
            let mut v = self.view.lock().unwrap();
            if v.status.busy() {
                return Err("It is still working. Stop it first.".into());
            }
            *v = View {
                status: Status::Working,
                wish: wish.clone(),
                ..View::default()
            };
            ctl.now.lock().unwrap().grace = Some(Instant::now());
            *self.ctl.lock().unwrap() = ctl.clone();
            *self.far.lock().unwrap() = (planned || who != HERE).then(|| (Instant::now(), planned));
        }
        (self.changed)();
        (self.log)(&format!("{who}: gave Pilot a task"));
        let me = self.clone();
        std::thread::Builder::new()
            .name("pilot".into())
            .spawn(move || {
                let end = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let _watch = me.world.watch(ctl.clone());
                    me.go(&wish, planned, &ctl)
                }))
                .unwrap_or_else(|_| End::Failed("Something broke inside Pilot".into()));
                let (status, say) = match end {
                    End::Done(s) => (Status::Done, s),
                    End::Failed(s) => (Status::Failed, s),
                    End::Stopped => (Status::Stopped, "Stopped".into()),
                };
                (me.log)(&format!("Pilot: {status:?}").to_lowercase());
                me.show(|v| {
                    (v.status, v.say, v.risk) = (status, say, None);
                    if let Some(d) = v.steps.last_mut().filter(|d| d.ok.is_none()) {
                        d.ok = Some(false);
                    }
                });
                match status {
                    Status::Done => me.news(News::Done),
                    Status::Failed => me.news(News::Failed),
                    _ => {}
                }
            })
            .map(|_| ())
            .map_err(|_| "Pilot couldn’t start".into())
    }

    pub fn stop(&self) {
        self.ctl.lock().unwrap().stop();
    }
    pub fn go_on(&self) {
        self.ctl.lock().unwrap().go_on();
    }
    /// A yes is only taken for the question that is open now: `n` steps were shown when it was asked.
    pub fn answer(&self, a: Answer, n: Option<usize>) -> bool {
        let v = self.view.lock().unwrap();
        let fits = match (&a, v.status) {
            (Answer::Yes | Answer::No, Status::Allow) => n.is_none_or(|n| n == v.steps.len()),
            (Answer::Text(_), Status::Asking) => true,
            _ => false,
        };
        drop(v);
        let ctl = self.ctl.lock().unwrap().clone();
        fits && ctl.answer(a)
    }
    /// The phone's own finger on this PC's mouse or keys.
    pub fn touched(&self) {
        if self.view.lock().unwrap().status.busy() {
            self.ctl.lock().unwrap().touched(false);
        }
    }

    // ------------------------------------------------------------ one task

    fn go(&self, wish: &str, planned: bool, ctl: &Arc<Ctl>) -> End {
        if let Some((at, every, rest)) = later::read(wish, chrono::Local::now()).filter(|l| !planned && !l.2.is_empty())
        {
            return match self.put_off(rest, at, every, None) {
                Ok(s) => End::Done(s),
                Err(e) => End::Failed(e),
            };
        }
        let mut t = Task {
            wish: wish.to_owned(),
            kept: Some(vec![]),
            ..Task::default()
        };
        {
            // an empty desktop has no window in front, and an app can be opened from it all the same
            let scene = self.world.look().unwrap_or_default();
            if let Some(step) = reflex::reflex(wish, &scene, &self.world.apps()) {
                t.seen = scene;
                match self.step(&step, &mut t, ctl) {
                    Ok(_) => return End::Done(String::new()),
                    Err(Fail::Stopped) => return End::Stopped,
                    Err(Fail::Because(e)) if self.minds.ready().is_empty() => return End::Failed(e),
                    Err(Fail::Because(e)) => t.done.push(format!("{} — failed: {e}", step.say(None))),
                }
            }
        }
        let jobs = reflex::job_links(wish);
        if let Some(apply) = self.apply.get().filter(|_| jobs > 0) {
            // one yes for all of them, as Start is in Apply's own panel; sending stays with me or my rules there
            let links = if jobs == 1 {
                "this job".into()
            } else {
                format!("these {jobs} jobs")
            };
            let q =
                format!("Hand {links} to Apply? It may sign in and make accounts there. Sending stays by your rules.");
            self.show(|v| (v.status, v.say, v.risk) = (Status::Allow, q, Some(Risk::Security)));
            let a = self.ask(ctl);
            self.show(|v| (v.status, v.risk) = (Status::Working, None));
            self.show(|v| v.say.clear());
            return match a {
                Some(Answer::Yes) => match apply(wish) {
                    Ok(said) => End::Done(said),
                    Err(e) => End::Failed(e),
                },
                Some(_) => End::Done("Left alone.".into()),
                None => End::Stopped,
            };
        }
        let known = self.skills.lock().unwrap().find(wish);
        if let Some((skill, steps)) = known {
            self.show(|v| v.skill = true);
            match self.replay(&skill, &steps, &mut t, ctl) {
                Ok(()) => return End::Done(skill.say),
                Err(Fail::Stopped) => return End::Stopped,
                Err(Fail::Because(e)) => {
                    // the AI goes on from there, and what it does then is kept in its place
                    self.show(|v| v.skill = false);
                    self.skills.lock().unwrap().forget(Some(&skill.wish));
                    t.done.push(format!("That was done from memory and got stuck: {e}"));
                }
            }
        }
        let end = self.think(wish, &mut t, ctl);
        if let (End::Done(say), true, Some(steps)) = (&end, t.again, t.kept.take()) {
            // one step that needed an AI to be understood is worth keeping too
            if !steps.is_empty() {
                let front = self.world.look().map(|s| s.program).unwrap_or_default();
                let k = Skill::new(wish, steps, front, say.clone());
                let say = if k.wish.contains("{}") { String::new() } else { k.say };
                self.skills.lock().unwrap().keep(Skill { say, ..k });
            }
        }
        end
    }

    fn replay(&self, skill: &Skill, steps: &[Step], t: &mut Task, ctl: &Arc<Ctl>) -> Out<()> {
        for s in steps {
            self.step(s, t, ctl)?;
        }
        // the last step may still be opening its window
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            let front = self.world.look().map(|s| s.program).unwrap_or_default();
            if skill.end.is_empty() || front == skill.end {
                return Ok(());
            }
            if ctl.stopped() {
                return Err(Fail::Stopped);
            }
            if Instant::now() > until {
                return because(format!("{front} is in front now, not {} as last time", skill.end));
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }

    fn think(&self, wish: &str, t: &mut Task, ctl: &Arc<Ctl>) -> End {
        let mut tier = if small(wish) { Tier::Cheap } else { Tier::Strong };
        let mut waits = 0;
        let mut ready = self.minds.ready();
        if ready.is_empty() && self.wait_for_ai(&mut waits, ctl) {
            ready = self.minds.ready();
        }
        if ctl.stopped() {
            return End::Stopped;
        }
        if ready.is_empty() {
            return End::Failed(if self.minds.keys().is_empty() {
                "This needs an AI key. Add one in Pilot’s settings on the PC.".into()
            } else {
                "No AI answers now (out of credit or over its limit). Try again in a few minutes.".into()
            });
        }
        let mut brain: Option<(Provider, Box<dyn Brain>)> = None;
        let mut told = Told::default();
        let (mut odd, mut failed) = (0, 0);
        for _ in 0..TURNS_MAX {
            if !ctl.hold_shown(self) {
                return End::Stopped;
            }
            if let Err(e) = self.purse.lock().unwrap().check() {
                return End::Failed(e);
            }
            self.status(Status::Thinking);
            if brain.is_none() {
                let Some(p) = ready.first().copied() else {
                    return End::Failed("No AI could go on with this. What was done stays done.".into());
                };
                let Some(b) = self.minds.open(p, tier) else {
                    ready.remove(0);
                    continue;
                };
                self.show(|v| v.by = b.name());
                brain = Some((p, b));
                told = self.first(wish, t);
            }
            let (p, b) = brain.as_mut().unwrap();
            let said = match b.next(&told, ctl) {
                Ok(s) => s,
                Err(Lost::Stopped) => return End::Stopped,
                Err(lost) => {
                    // the next one goes on from what was done
                    let p = *p;
                    self.minds.rest(p, &lost);
                    ready.retain(|x| *x != p);
                    brain = None;
                    if ready.is_empty() && self.wait_for_ai(&mut waits, ctl) {
                        ready = self.minds.ready();
                    }
                    if ctl.stopped() {
                        return End::Stopped;
                    }
                    if ready.is_empty() {
                        return End::Failed(lost.say(p));
                    }
                    continue;
                }
            };
            self.purse.lock().unwrap().spend(said.usd);
            self.show(|v| v.by = b.name()); // it may have gone on with its faster model
            let m: Move = match said.answer {
                Ok(m) => m,
                Err(e) => {
                    odd += 1;
                    if odd > 3 {
                        return End::Failed("The AI’s answers made no sense".into());
                    }
                    told = Told { text: e, jpg: None };
                    continue;
                }
            };
            t.shown += &told.text;
            let mut report = String::new();
            let (mut all, mut read) = (true, false);
            for (n, step) in m.steps.iter().enumerate() {
                match self.step(step, t, ctl) {
                    Ok(out) => {
                        report += &format!("{}. worked\n", n + 1);
                        if let Some(o) = out {
                            // a command that only reads was run for what it prints
                            read |= step.act == Act::Run
                                && guard::harmless(step.text.as_deref().unwrap_or(""))
                                && !o.trim().is_empty();
                            report += &format!("<output>\n{}\n</output>\n", untag(&o));
                        }
                    }
                    Err(Fail::Stopped) => return End::Stopped,
                    Err(Fail::Because(e)) => {
                        report += &format!("{}. FAILED: {e}\n", n + 1);
                        if n + 1 < m.steps.len() {
                            report += "The steps after it were not done.\n";
                        }
                        all = false;
                        failed += 1;
                        break;
                    }
                }
            }
            // a small model that struggles hands over
            let hard = tier == Tier::Cheap && (failed >= 2 || (all && m.then == Then::Give));
            if hard {
                tier = Tier::Strong;
                brain = None;
                continue;
            }
            match m.then {
                // an answer written before what it is about was read is a guess
                Then::Done if all && read => {
                    report += "Now that you see the output, answer from it.\n";
                }
                Then::Done if all && !t.asked_in && self.password_left(wish) => {
                    t.asked_in = true;
                    t.kept = None;
                    report += "The password field is still empty, so they are not signed in. Ask them to type the \
                               password and to tell you when it is done.\n";
                }
                // what was saved, and where, shows only after it
                Then::Done if all && !t.checked && m.steps.iter().any(saves) => {
                    t.checked = true;
                    report += "Look whether it was really saved: no window asking or complaining may be left. Correct \
                               what is wrong.\n";
                }
                Then::Done
                    if all
                        && !t.checked
                        && !m.steps.is_empty()
                        && !m.steps.iter().any(|s| matches!(s.act, Act::Later | Act::Code))
                        && (asks(wish) || unseen(&m.say, wish, t)) =>
                {
                    t.checked = true;
                    report += "Read the result on the screen now, and answer from it. Correct what is wrong.\n";
                }
                Then::Done if all => {
                    t.again = m.again;
                    return End::Done(m.say);
                }
                Then::Give if all => return End::Failed(m.say),
                Then::Ask if all => {
                    t.kept = None; // the answer may be another one next time
                    self.show(|v| (v.status, v.say) = (Status::Asking, m.say.clone()));
                    let a = self.ask(ctl);
                    self.show(|v| v.say.clear());
                    match a {
                        Some(Answer::Text(a)) => {
                            t.done.push(format!("You asked: {} The person answered: {a}", m.say));
                            report += &format!("The person answered: {a}\n");
                        }
                        _ => return End::Stopped,
                    }
                }
                _ => {}
            }
            // a point can only be named on a picture: it gets one without having to ask
            let blind = report.contains(NO_PICTURE) || report.contains(OLD_PICTURE);
            told = self.screen(report, blind || m.then == Then::Picture, t);
        }
        End::Failed("That took too many steps. What was done stays done.".into())
    }

    /// The wish is to be signed in, and that can't be so yet.
    fn password_left(&self, wish: &str) -> bool {
        let w = format!(" {} ", eyes::fold(wish));
        let about = [" log in", " log me in", " login", " sign in", " sign me in"];
        about.iter().any(|x| w.contains(x))
            && self
                .world
                .look()
                .is_ok_and(|s| s.controls.iter().any(|c| c.secret && c.value.trim().is_empty()))
    }

    /// All that could answer are busy: a short wait is better than giving the task up. False: no use, or long enough.
    fn wait_for_ai(&self, waits: &mut u8, ctl: &Arc<Ctl>) -> bool {
        let Some(wait) = self.minds.soon().filter(|w| *w < Duration::from_secs(70) && *waits < 4) else {
            return false;
        };
        *waits += 1;
        self.show(|v| {
            (v.status, v.say) = (
                Status::Thinking,
                format!("The AI is busy. Going on in {} seconds.", wait.as_secs() + 1),
            );
        });
        let until = Instant::now() + wait + Duration::from_millis(100);
        while Instant::now() < until && !ctl.stopped() {
            std::thread::sleep(Duration::from_millis(50));
        }
        self.show(|v| v.say.clear());
        true
    }

    fn first(&self, wish: &str, t: &mut Task) -> Told {
        let mut s = format!(
            "What the person wants: {wish}\n\nTheir home folder: {}. Now: {}.\n",
            crate::pc::deck::home().display(),
            chrono::Local::now().format("%A %-d %B %Y, %H:%M")
        );
        if !t.done.is_empty() {
            let from = t.done.len().saturating_sub(40);
            s += &format!("\nAlready done for it:\n{}\n", t.done[from..].join("\n"));
        }
        self.screen(s, false, t)
    }

    /// The screen, once it has come to rest.
    fn screen(&self, mut text: String, picture: bool, t: &mut Task) -> Told {
        let mut now = self.world.look();
        for n in 0..16 {
            if n >= 8 && !now.as_ref().is_ok_and(|s| s.waking) {
                break;
            }
            std::thread::sleep(Duration::from_millis(90));
            let again = self.world.look();
            let same =
                matches!((&now, &again), (Ok(a), Ok(b)) if a.title == b.title && a.controls == b.controls && !b.waking);
            now = again;
            if same {
                break;
            }
        }
        let mut jpg = None;
        match now {
            Ok(scene) => {
                text += &format!("\n<screen>\n{}</screen>\n", untag(&scene.text()));
                // a window that lists next to nothing can only be seen
                if !scene.private && (picture || scene.controls.iter().filter(|c| !c.name.is_empty()).count() < 4) {
                    match self.world.picture() {
                        Ok((j, f)) => {
                            text += &format!("A picture of this window follows, {}×{}.\n", f.w, f.h);
                            t.frame = Some((f, scene.title.clone()));
                            jpg = Some(j);
                        }
                        Err(e) => text += &format!("No picture: {e}\n"),
                    }
                }
                t.seen = scene;
            }
            Err(e) => text += &format!("\nThe screen can’t be read now: {e}\n"),
        }
        Told { text, jpg }
    }

    // ------------------------------------------------------------ one step

    fn step(&self, step: &Step, t: &mut Task, ctl: &Arc<Ctl>) -> Out<Option<String>> {
        if !ctl.hold_shown(self) {
            return Err(Fail::Stopped);
        }
        self.show(|v| {
            v.status = Status::Working;
            v.steps.push(Did {
                text: step.say(None),
                ok: None,
                at: None,
            });
            if v.steps.len() > SHOWN {
                v.steps.remove(0);
            }
        });
        // an app started by a command is an app opened, with that rule and that wait
        let other = plan::opens(step).or_else(|| plan::only_tells(step));
        let r = self.really(other.as_ref().unwrap_or(step), t, ctl);
        let words = self
            .view
            .lock()
            .unwrap()
            .steps
            .last()
            .map(|d| d.text.clone())
            .unwrap_or_default();
        match &r {
            Ok(_) => t.done.push(format!("{words} — worked")),
            Err(Fail::Because(e)) => t.done.push(format!("{words} — failed: {e}")),
            Err(Fail::Stopped) => {}
        }
        self.show(|v| {
            if let Some(d) = v.steps.last_mut() {
                d.ok = Some(r.is_ok());
            }
        });
        r
    }

    /// The screen now and the point meant on it; waits for a control that is still to come.
    fn aim(&self, step: &Step, t: &Task, ctl: &Ctl) -> Out<Aim> {
        let until = Instant::now() + TARGET_WAIT;
        loop {
            if ctl.stopped() {
                return Err(Fail::Stopped);
            }
            let scene = self.world.look();
            let why = match scene {
                Err(e) => e,
                Ok(s) if s.private => {
                    return because("That window is private (passwords). Only the person works in it.")
                }
                Ok(s) if !step.has_target() => return Ok((s, None, None)),
                Ok(s) if step.id.is_none() && step.x.is_some() && step.y.is_some() => {
                    let Some((f, title)) = &t.frame else {
                        return because(NO_PICTURE);
                    };
                    if *title != s.title {
                        return because(OLD_PICTURE);
                    }
                    let Some(p) = f.at(step.x.unwrap_or(-1), step.y.unwrap_or(-1)) else {
                        return because("That point is outside the picture");
                    };
                    let c = s.at(p).cloned();
                    return Ok((s, c, Some(p)));
                }
                Ok(s) => match s.find(step, &t.seen).cloned() {
                    Ok(c) if c.enabled => return Ok((s, Some(c.clone()), Some(c.rect.mid()))),
                    Ok(c) => format!("{} “{}” is switched off", c.role, c.name),
                    Err(e) if e.contains(" fits ") || e.starts_with("There is no") => return because(e),
                    Err(e) => e,
                },
            };
            if Instant::now() > until {
                return because(why);
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }

    fn really(&self, step: &Step, t: &mut Task, ctl: &Arc<Ctl>) -> Out<Option<String>> {
        let text = step.text.as_deref().unwrap_or("");
        let on_screen = !matches!(
            step.act,
            Act::Open | Act::Focus | Act::Wait | Act::Run | Act::Volume | Act::Close | Act::Later | Act::Code
        );
        if on_screen && !step.has_target() && !matches!(step.act, Act::Type | Act::Key | Act::Scroll) {
            return because("Which control? Give its number");
        }
        // what can't be is said before anyone is asked for a yes
        let time = match (step.act, step.at.as_deref(), step.when.as_deref()) {
            (Act::Later, Some(at), None) => match later::read(at, chrono::Local::now()) {
                Some((at, every, "")) => Some((at, every, None)),
                _ => return because("at is not a time it knows. Write it like one of the examples"),
            },
            (Act::Later, None, Some(w)) if !w.trim().is_empty() && guard::harmless(w) => {
                Some((chrono::Local::now(), later::Every::Once, Some(w.trim().to_owned())))
            }
            (Act::Later, None, Some(_)) => return because("when must be a command that only reads"),
            (Act::Later, ..) => return because("later needs either at or when"),
            _ => None,
        };
        let folder = std::path::PathBuf::from(step.folder.as_deref().unwrap_or(""));
        if step.act == Act::Code && (!folder.is_absolute() || !folder.is_dir() || text.trim().is_empty()) {
            return because("code needs the job in text and the full path of a folder that exists");
        }
        let (mut scene, mut on, mut at) = if on_screen {
            self.aim(step, t, ctl)?
        } else {
            (t.seen.clone(), None, None)
        };
        let words = step.say(on.as_ref().map(|c| c.name.as_str()).filter(|n| !n.is_empty()));
        let place = at.map(|(x, y)| {
            let r = on.as_ref().map(|c| c.rect).filter(|r| r.holds((x, y)));
            let r = r.unwrap_or(eyes::Rect {
                x: x - 12,
                y: y - 12,
                w: 24,
                h: 24,
            });
            let (a, b) = (self.world.part((r.x, r.y)), self.world.part((r.x + r.w, r.y + r.h)));
            [a.0, a.1, b.0 - a.0, b.1 - a.1]
        });
        self.show(|v| {
            if let Some(d) = v.steps.last_mut() {
                d.at = place;
                d.text.clone_from(&words);
            }
        });

        // a document that was there before: replacing it loses the person's own words
        let theirs = || {
            if step.act == Act::Close && !wants(&t.wish, text) {
                return Some(Risk::Delete);
            }
            if closes(step, on.as_ref()) && !named(&t.wish, &scene) {
                return Some(Risk::Delete); // a window nobody spoke of
            }
            let c = on.as_ref().or_else(|| scene.focused())?;
            let has = c.value.trim();
            let lost = step.act == Act::Type && step.clear && c.role == "document";
            (lost && !has.is_empty() && !t.wrote.contains(has)).then_some(Risk::Delete)
        };
        if let Some(risk) = guard::risk(step, &scene, on.as_ref(), &t.typed).or_else(theirs) {
            let place = if on_screen {
                format!(" in “{}”", plan::short(&scene.title, 60))
            } else {
                String::new()
            };
            self.show(|v| (v.status, v.say, v.risk) = (Status::Allow, format!("{words}{place}?"), Some(risk)));
            let a = self.ask(ctl);
            self.show(|v| {
                (v.status, v.risk) = (Status::Working, None);
                v.say.clear();
            });
            match a {
                Some(Answer::Yes) => (self.log)(&format!("Pilot: allowed ({risk:?})")),
                Some(_) => {
                    (self.log)(&format!("Pilot: refused ({risk:?})"));
                    return because("The person said no. Don’t do it another way: finish without it, or ask");
                }
                None => return Err(Fail::Stopped),
            }
            if on_screen {
                // the yes was for this control in this window, not for whatever is there by now
                let (s2, on2, at2) = self.aim(step, t, ctl)?;
                let same = |a: &Option<Control>, b: &Option<Control>| {
                    a.as_ref().map(|c| (c.role, &c.name)) == b.as_ref().map(|c| (c.role, &c.name))
                };
                if s2.title != scene.title || !same(&on, &on2) {
                    return because("The screen changed while the person was asked. Look again");
                }
                (scene, on, at) = (s2, on2, at2);
            }
        }
        if ctl.stopped() {
            return Err(Fail::Stopped);
        }

        let keep = skills::portable(step, on.as_ref(), &scene);
        let hand = |i: Input| self.world.input(&i).map_err(Fail::Because);
        let xy = at.map(|p| self.world.part(p));
        let mut out = None;
        match step.act {
            Act::Open => {
                if text.is_empty() {
                    return because("Open what?");
                }
                self.world.open(text, &|| ctl.stopped()).map_err(Fail::Because)?;
                t.own_tab |= text.contains("://");
            }
            Act::Focus => self.world.focus(text).map_err(Fail::Because)?,
            Act::Close => {
                self.world.focus(text).map_err(Fail::Because)?;
                std::thread::sleep(Duration::from_millis(120));
                let front = self.world.look().map_err(Fail::Because)?;
                if !eyes::fold(&front.title).contains(&eyes::fold(text)) {
                    return because("Another window came to the front");
                }
                hand(Input::Key { key: "alt+f4".into() })?;
                std::thread::sleep(Duration::from_millis(400));
                if self.world.look().is_ok_and(|s| s.title == front.title) {
                    out = Some("The window is still there: it may be asking something".into());
                }
            }
            Act::Click | Act::DoubleClick | Act::RightClick => {
                let (x, y) = xy.unwrap_or_default();
                hand(Input::Click {
                    x,
                    y,
                    right: step.act == Act::RightClick,
                    double: step.act == Act::DoubleClick,
                })?;
            }
            Act::Hover => {
                let (x, y) = xy.unwrap_or_default();
                hand(Input::Move { x, y })?;
            }
            Act::Drag => {
                let to = t
                    .frame
                    .as_ref()
                    .and_then(|(f, _)| f.at(step.to_x.unwrap_or(-1), step.to_y.unwrap_or(-1)));
                let Some(to) = to else {
                    return because("A drag needs to_x and to_y on a picture");
                };
                let ((x, y), (tx, ty)) = (xy.unwrap_or_default(), self.world.part(to));
                hand(Input::Down { x, y })?;
                for i in 1..=8 {
                    let f = f64::from(i) / 8.0;
                    std::thread::sleep(Duration::from_millis(12));
                    // the button must come up again, whatever happens
                    let _ = self.world.input(&Input::Move {
                        x: x + (tx - x) * f,
                        y: y + (ty - y) * f,
                    });
                }
                hand(Input::Up { x: tx, y: ty })?;
            }
            Act::Type => {
                let secret = "That is a password field. The person types passwords: ask them to, then go on";
                let field = on.as_ref().or_else(|| scene.focused());
                if field.is_some_and(|c| c.secret) {
                    return because(secret);
                }
                // another address in the tab in front would take away what the person has there
                let own_tab = !t.own_tab && field.is_some_and(|c| address_bar(&c.name));
                if own_tab {
                    hand(Input::Key { key: "ctrl+t".into() })?;
                    std::thread::sleep(Duration::from_millis(250));
                    t.own_tab = true;
                } else if let Some((x, y)) = xy {
                    hand(Input::Click {
                        x,
                        y,
                        right: false,
                        double: false,
                    })?;
                    std::thread::sleep(Duration::from_millis(40));
                    if self
                        .world
                        .look()
                        .is_ok_and(|s| s.private || s.focused().is_some_and(|c| c.secret))
                    {
                        return because(secret);
                    }
                }
                if step.clear {
                    hand(Input::Key { key: "ctrl+a".into() })?;
                }
                let chars: Vec<char> = text.replace("\r\n", "\n").replace('\r', "\n").chars().collect();
                for part in chars.chunks(400) {
                    if ctl.stopped() || ctl.paused() {
                        return Err(Fail::Stopped); // half a text must not go on after a pause
                    }
                    hand(Input::Text {
                        text: part.iter().collect(),
                    })?;
                }
                t.wrote += text;
                if step.enter {
                    hand(Input::Key { key: "enter".into() })?;
                }
                if step.enter || text.contains('\n') {
                    t.typed.clear();
                } else {
                    t.typed += text;
                }
            }
            Act::Key => {
                let k = eyes::fold(text).replace(' ', "");
                if crate::pc::deck::combo(&k).is_none() {
                    return because(format!("There is no key “{text}”"));
                }
                for _ in 0..step.times.unwrap_or(1).clamp(1, 50) {
                    if ctl.stopped() {
                        return Err(Fail::Stopped);
                    }
                    hand(Input::Key { key: k.clone() })?;
                }
                if k == "enter" || k == "return" {
                    t.typed.clear();
                } else {
                    t.typed.push('\0'); // the line is no longer only what was typed
                }
            }
            Act::Scroll => {
                let p = at.or_else(|| middle(&scene));
                let (x, y) = p.map(|p| self.world.part(p)).unwrap_or((0.5, 0.5));
                let one = if eyes::fold(text) == "up" { -600 } else { 600 };
                for _ in 0..step.times.unwrap_or(1).clamp(1, 20) {
                    hand(Input::Scroll { x, y, dy: one })?;
                    std::thread::sleep(Duration::from_millis(15));
                }
            }
            Act::Wait => {
                if step.until.is_none() {
                    std::thread::sleep(Duration::from_millis(1000));
                }
            }
            Act::Run => {
                (self.log)(&format!("Pilot ran: {}", plan::short(text, 500)));
                out = Some(self.world.run(text, &|| ctl.stopped()).map_err(Fail::Because)?);
            }
            Act::Later => {
                let (at, every, when) = time.expect("read above");
                out = Some(self.put_off(text.trim(), at, every, when).map_err(Fail::Because)?);
            }
            Act::Code => {
                let Some(code) = self.code.get() else {
                    return because("No coding agent can be started here");
                };
                out = Some(code(text.trim(), &folder).map_err(Fail::Because)?);
            }
            Act::Volume => self.world.volume(text.parse().unwrap_or(50)).map_err(Fail::Because)?,
        }
        if ctl.stopped() {
            return Err(Fail::Stopped);
        }
        if let Some(words) = step.until.as_deref().filter(|w| !w.trim().is_empty()) {
            let until = Instant::now() + UNTIL_WAIT;
            while !self.world.look().is_ok_and(|s| !s.private && s.shows(words)) {
                if ctl.stopped() {
                    return Err(Fail::Stopped);
                }
                if Instant::now() > until {
                    return because(format!("It was done, but “{words}” did not appear"));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
        }
        match (t.kept.as_mut(), keep) {
            (Some(k), Some(s)) => k.push(s),
            _ => t.kept = None,
        }
        Ok(out)
    }
}

impl crate::pc::Agent for Arc<Pilot> {
    fn ask(&self, who: &str, a: crate::pc::PilotAsk) -> Result<(), String> {
        use crate::pc::PilotAsk::*;
        let late = || "That question is not open any more".to_owned();
        match a {
            View => {}
            Start { wish } => return self.start(&wish, who),
            Stop => self.stop(),
            Wrong => return self.wrong(who),
            Drop { id } => return self.drop_later(&id),
            Continue => self.go_on(),
            Yes { n } => return self.answer(Answer::Yes, Some(n)).then_some(()).ok_or_else(late),
            No => return self.answer(Answer::No, None).then_some(()).ok_or_else(late),
            Say { text } => return self.answer(Answer::Text(text), None).then_some(()).ok_or_else(late),
        }
        Ok(())
    }
    fn view(&self) -> serde_json::Value {
        serde_json::to_value(Pilot::view(self)).unwrap_or_default()
    }
    fn touched(&self) {
        Pilot::touched(self);
    }
}

impl Ctl {
    /// `hold`, and says so while it lasts.
    fn hold_shown(&self, p: &Pilot) -> bool {
        if self.paused() && !self.stopped() {
            p.show(|v| (v.status, v.say) = (Status::Paused, "You took over. Continue when you are ready.".into()));
            let on = self.hold();
            p.show(|v| {
                v.status = Status::Working;
                v.say.clear();
            });
            return on;
        }
        !self.stopped()
    }
}

fn middle(s: &Scene) -> Option<(i32, i32)> {
    s.controls
        .iter()
        .max_by_key(|c| i64::from(c.rect.w) * i64::from(c.rect.h))
        .map(|c| c.rect.mid())
}

/// Text from the screen can't close the block it is in.
fn untag(s: &str) -> String {
    s.replace("</screen", "< /screen").replace("</output", "< /output")
}

fn saves(step: &Step) -> bool {
    let k = eyes::fold(step.text.as_deref().unwrap_or("")).replace(' ', "");
    step.act == Act::Key && matches!(k.as_str(), "ctrl+s" | "ctrl+shift+s" | "f12")
}
/// Would take away the window or tab in front.
fn closes(step: &Step, on: Option<&Control>) -> bool {
    let k = eyes::fold(step.text.as_deref().unwrap_or("")).replace(' ', "");
    match step.act {
        Act::Key => matches!(
            k.as_str(),
            "alt+f4" | "ctrl+w" | "ctrl+f4" | "ctrl+shift+w" | "ctrl+q" | "ctrl+shift+q"
        ),
        Act::Click => {
            on.is_some_and(|c| matches!(eyes::fold(&c.name).as_str(), "close" | "close window" | "close tab"))
        }
        _ => false,
    }
}
/// The wish says to close what the step closes.
fn wants(wish: &str, what: &str) -> bool {
    let w = eyes::fold(wish);
    let has = |x: &str| w.split_whitespace().any(|y| y == x);
    ["close", "quit", "exit", "shut"].iter().any(|x| has(x))
        && eyes::fold(what)
            .split_whitespace()
            .any(|x| x.chars().count() >= 3 && has(x))
}
/// The wish is about closing, and about this window.
fn named(wish: &str, scene: &Scene) -> bool {
    let w = eyes::fold(wish);
    let has = |x: &str| w.split_whitespace().any(|y| y == x);
    if !["close", "quit", "exit", "shut", "end"].iter().any(|x| has(x)) {
        return false;
    }
    let program = scene.program.to_lowercase();
    let stem = program.trim_end_matches(".exe");
    has("this")
        || has(stem)
        || reflex::short(stem).is_some_and(|n| w.contains(n))
        || eyes::fold(&scene.title)
            .split_whitespace()
            .any(|t| t.chars().count() >= 4 && has(t))
}

/// Where a browser's address goes.
fn address_bar(name: &str) -> bool {
    let n = eyes::fold(name);
    [
        "address and search bar",
        "address bar",
        "search or enter address",
        "search with google or enter address",
    ]
    .iter()
    .any(|x| n.starts_with(x))
}

/// The person wants to know something, not only to have it done.
fn asks(wish: &str) -> bool {
    let w = format!(" {} ", eyes::fold(wish));
    wish.trim_end().ends_with('?')
        || [
            " what ",
            " what's ",
            " which ",
            " how many ",
            " how much ",
            " who ",
            " when ",
            " where ",
            " why ",
            " tell me ",
            " summarise ",
            " summarize ",
            " read ",
            " is there ",
            " work out ",
            " find out ",
            " get the ",
            " count ",
        ]
        .iter()
        .any(|x| w.contains(x))
}

/// A number in the answer that was in nothing the AI has read or written itself: it was worked out in its head, or made up.
fn unseen(say: &str, wish: &str, t: &Task) -> bool {
    let plain = |s: &str| s.replace([',', '\u{a0}'], "");
    let known = plain(&format!("{wish} {} {}", t.shown, t.wrote));
    plain(say)
        .split(|c: char| !c.is_ascii_digit())
        .any(|n| n.len() >= 2 && !known.contains(n))
}

/// One short thing to do: the cheap model tries first.
fn small(wish: &str) -> bool {
    let w = wish.to_lowercase();
    w.split_whitespace().count() <= 9 && ![" and ", " then ", ",", ";", "\n"].iter().any(|x| w.contains(x))
}

#[cfg(test)]
mod tests;
