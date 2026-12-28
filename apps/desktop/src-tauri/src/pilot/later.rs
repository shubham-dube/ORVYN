//! What is to be done later (spec 0039 step 4): at a time, again and again, or once something is so. Times are read here,
//! without an AI. The list is kept as the skills are: readable only by this Windows user.
use std::path::PathBuf;

use chrono::{DateTime, Datelike, Days, Duration, Local, NaiveDate, NaiveTime, TimeZone, Timelike};
use serde::{Deserialize, Serialize};

const MOST: usize = 50;
/// how often it looks whether something is so, and for how long at most
pub const LOOK_EVERY: i64 = 20_000;
pub const LOOK_FOR: i64 = 24 * 3_600_000;
/// later than this it is not done any more: the PC was off or locked
pub const LATE: i64 = 60 * 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Every {
    Once,
    Minutes(u32),
    /// Monday is bit 0; the minute of the day
    Days(u8, u32),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Later {
    pub id: String,
    /// empty: only tell me
    pub wish: String,
    /// unix ms
    pub at: i64,
    pub every: Every,
    /// a command that only looks, and prints True once it is so
    pub when: Option<String>,
    /// when it was asked for
    pub since: i64,
}

/// As the phone, the web and the PC's own window show it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shown {
    pub id: String,
    pub wish: String,
    pub when: String,
}

fn number(w: &str) -> Option<u32> {
    match w {
        "a" | "an" | "one" => Some(1),
        "two" => Some(2),
        "three" => Some(3),
        "five" => Some(5),
        "ten" => Some(10),
        "fifteen" => Some(15),
        "twenty" => Some(20),
        "thirty" => Some(30),
        _ => w.parse().ok().filter(|n| (1..=10_000).contains(n)),
    }
}
fn minutes(unit: &str) -> Option<u32> {
    match unit {
        "minute" | "minutes" | "min" | "mins" => Some(1),
        "hour" | "hours" | "hr" | "hrs" => Some(60),
        "day" | "days" => Some(24 * 60),
        "week" | "weeks" => Some(7 * 24 * 60),
        _ => None,
    }
}
fn weekday(w: &str) -> Option<u8> {
    let w = w.strip_suffix('s').filter(|w| w.ends_with("day")).unwrap_or(w);
    [
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    ]
    .iter()
    .position(|d| *d == w)
    .map(|i| i as u8)
}

/// A time of day, how many words it took, and whether the half of the day was said.
fn clock(w: &[String]) -> Option<(NaiveTime, usize, bool)> {
    let first = w.first()?.as_str();
    match first {
        "noon" => return Some((NaiveTime::from_hms_opt(12, 0, 0)?, 1, true)),
        "midnight" => return Some((NaiveTime::MIN, 1, true)),
        _ => {}
    }
    let half = |s: &str| match s.replace('.', "").as_str() {
        "am" => Some(false),
        "pm" => Some(true),
        _ => None,
    };
    let digits = first.trim_end_matches(|c: char| !c.is_ascii_digit());
    let tail = &first[digits.len()..];
    let mut used = 1;
    let mut pm = None;
    if !tail.is_empty() {
        pm = Some(half(tail)?);
    } else if let Some(p) = w.get(1).and_then(|n| half(n)) {
        (pm, used) = (Some(p), 2);
    }
    if used == 1 && pm.is_none() && w.get(1).is_some_and(|n| n == "o'clock" || n == "o’clock") {
        used = 2;
    }
    let (h, m) = digits.split_once([':', '.']).unwrap_or((digits, "0"));
    if digits.contains([':', '.']) && m.len() != 2 {
        return None;
    }
    let (mut h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    if let Some(pm) = pm {
        if !(1..=12).contains(&h) {
            return None;
        }
        h = h % 12 + if pm { 12 } else { 0 };
    }
    // 14:00 and 09:00 say it themselves
    let sure = pm.is_some() || h > 12 || h == 0 || digits.starts_with('0');
    Some((NaiveTime::from_hms_opt(h, m, 0)?, used, sure))
}

fn local(d: NaiveDate, t: NaiveTime) -> Option<DateTime<Local>> {
    // an hour that the clocks skip is taken an hour later
    let at = d.and_time(t);
    Local
        .from_local_datetime(&at)
        .earliest()
        .or_else(|| Local.from_local_datetime(&(at + Duration::hours(1))).earliest())
}

/// The next time on one of these days, after `now`.
fn next_day(mask: u8, minute: u32, now: DateTime<Local>) -> Option<DateTime<Local>> {
    let t = NaiveTime::from_hms_opt(minute / 60, minute % 60, 0)?;
    (0..=7)
        .filter_map(|n| now.date_naive().checked_add_days(Days::new(n)))
        .filter(|d| mask & (1 << d.weekday().num_days_from_monday()) != 0)
        .find_map(|d| local(d, t).filter(|at| *at > now))
}

/// The words of a time at the start of a wish, and what is left of it. Only there: "book a table at 9" is not a schedule.
pub fn read(wish: &str, now: DateTime<Local>) -> Option<(DateTime<Local>, Every, &str)> {
    let said: Vec<&str> = wish.split_whitespace().collect();
    let w: Vec<String> = said
        .iter()
        .map(|w| w.trim_end_matches([',', ':', ';']).to_lowercase())
        .collect();
    let word = |i: usize| w.get(i).map_or("", String::as_str);
    let mut i = 1;
    let (at, every) = match word(0) {
        "in" => {
            let n = if word(1) == "half" && word(2) == "an" && word(3) == "hour" {
                i = 4;
                30
            } else {
                i = 3;
                number(word(1))?.checked_mul(minutes(word(2))?)?
            };
            (now + Duration::minutes(i64::from(n)), Every::Once)
        }
        "every" => {
            let mut mask = 0u8;
            let mut usual = None;
            let step = match (number(word(1)), minutes(word(2)), minutes(word(1))) {
                (Some(n), Some(m), _) if m <= 60 => Some((n * m, 3)),
                (None, _, Some(60)) => Some((60, 2)),
                _ => None,
            };
            if let Some((n, used)) = step {
                if n < 5 {
                    return None;
                }
                i = used;
                (now + Duration::minutes(i64::from(n)), Every::Minutes(n))
            } else {
                loop {
                    match word(i) {
                        "day" => mask |= 0x7f,
                        "morning" => (mask, usual) = (0x7f, Some(9 * 60)),
                        "evening" => (mask, usual) = (0x7f, Some(18 * 60)),
                        "night" => (mask, usual) = (0x7f, Some(21 * 60)),
                        "weekday" => mask |= 0x1f,
                        "weekend" => mask |= 0x60,
                        d => mask |= 1 << weekday(d)?,
                    }
                    i += 1;
                    // "every monday and friday", "every monday, friday"
                    let more = if word(i) == "and" { i + 1 } else { i };
                    if weekday(word(more)).is_none() {
                        break;
                    }
                    i = more;
                }
                let minute = if word(i) == "at" {
                    let (mut t, used, sure) = clock(&w[i + 1..])?;
                    i += 1 + used;
                    if !sure && usual.is_some_and(|u| u >= 12 * 60) && t.hour() < 12 {
                        t += Duration::hours(12);
                    }
                    t.hour() * 60 + t.minute()
                } else {
                    usual?
                };
                (next_day(mask, minute, now)?, Every::Days(mask, minute))
            }
        }
        _ => {
            let today = now.date_naive();
            let mut day = None;
            i = 0;
            let mut night = false;
            match word(0) {
                "today" => (day, i) = (Some(today), 1),
                "tonight" => (day, i, night) = (Some(today), 1, true),
                "tomorrow" => (day, i) = (today.succ_opt(), 1),
                "on" | "next" => {
                    let d = weekday(word(1))?;
                    let ahead = (7 + u64::from(d) - u64::from(today.weekday().num_days_from_monday())) % 7;
                    (day, i) = (today.checked_add_days(Days::new(if ahead == 0 { 7 } else { ahead })), 2);
                }
                _ => {}
            }
            if word(i) != "at" {
                return None;
            }
            let (t, used, sure) = clock(&w[i + 1..])?;
            i += 1 + used;
            let later = t + Duration::hours(12);
            let at = match day {
                Some(d) if night && !sure && t.hour() < 12 => local(d, later)?,
                Some(d) if !sure && d == today && local(d, t)? <= now => local(d, later)?,
                Some(d) => local(d, t)?,
                // "at 9": the next nine there is
                None => {
                    let mut all = vec![local(today, t)?, local(today.succ_opt()?, t)?];
                    if !sure {
                        all.extend([local(today, later)?, local(today.succ_opt()?, later)?]);
                    }
                    all.into_iter().filter(|a| *a > now).min()?
                }
            };
            if at <= now {
                return None;
            }
            (at, Every::Once)
        }
    };
    let rest = said
        .get(i)
        .map_or("", |r| &wish[r.as_ptr() as usize - wish.as_ptr() as usize..]);
    Some((at, every, rest.trim()))
}

/// "today at 21:00", "every day at 09:00".
pub fn words(at: i64, every: Every, now: DateTime<Local>) -> String {
    let Some(at) = Local.timestamp_millis_opt(at).single() else {
        return String::new();
    };
    match every {
        Every::Minutes(n) if n % 60 == 0 && n > 60 => format!("every {} hours", n / 60),
        Every::Minutes(60) => "every hour".into(),
        Every::Minutes(n) => format!("every {n} minutes"),
        Every::Days(mask, m) => {
            let days = match mask & 0x7f {
                0x7f => "day".to_owned(),
                0x1f => "weekday".into(),
                0x60 => "weekend".into(),
                some => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| some & (1 << i) != 0)
                    .map(|(_, d)| *d)
                    .collect::<Vec<_>>()
                    .join(", "),
            };
            format!("every {days} at {:02}:{:02}", m / 60, m % 60)
        }
        Every::Once => {
            let day = match (at.date_naive() - now.date_naive()).num_days() {
                0 => "today".to_owned(),
                1 => "tomorrow".into(),
                _ => at.format("%-d %b").to_string(),
            };
            format!("{day} at {}", at.format("%H:%M"))
        }
    }
}

pub struct List {
    path: PathBuf,
    all: Vec<Later>,
}
impl List {
    pub fn load(path: PathBuf) -> Self {
        let all = super::skills::read_file(&path).unwrap_or_default();
        Self { path, all }
    }
    fn save(&self) {
        super::skills::write_file(&self.path, &self.all);
    }
    pub fn add(&mut self, l: Later) -> Result<(), String> {
        if self.all.len() >= MOST {
            return Err(format!("{MOST} things are waiting already. Remove one first."));
        }
        self.all.push(l);
        self.save();
        Ok(())
    }
    pub fn remove(&mut self, id: &str) -> bool {
        let n = self.all.len();
        self.all.retain(|l| l.id != id);
        if self.all.len() < n {
            self.save();
        }
        self.all.len() < n
    }
    pub fn due(&self, now: i64) -> Vec<Later> {
        let mut d: Vec<_> = self.all.iter().filter(|l| l.at <= now).cloned().collect();
        d.sort_by_key(|l| l.at);
        d
    }
    /// Its turn is over: the next one, or gone.
    pub fn passed(&mut self, id: &str, now: DateTime<Local>) {
        let Some(l) = self.all.iter_mut().find(|l| l.id == id) else {
            return;
        };
        let next = match l.every {
            Every::Once => None,
            Every::Minutes(n) => Some(now + Duration::minutes(i64::from(n))),
            Every::Days(mask, minute) => next_day(mask, minute, now),
        };
        match next {
            Some(n) => l.at = n.timestamp_millis(),
            None => self.all.retain(|l| l.id != id),
        }
        self.save();
    }
    /// Looks again after a while; that needs no writing to the disk.
    pub fn again(&mut self, id: &str, at: i64) {
        if let Some(l) = self.all.iter_mut().find(|l| l.id == id) {
            l.at = at;
        }
    }
    pub fn clear(&mut self) {
        self.all.clear();
        self.save();
    }
    pub fn shown(&self, now: DateTime<Local>) -> Vec<Shown> {
        self.all
            .iter()
            .map(|l| Shown {
                id: l.id.clone(),
                wish: if l.wish.is_empty() {
                    "Tell me".into()
                } else {
                    l.wish.clone()
                },
                when: match &l.when {
                    Some(w) => format!("once this is true: {}", super::plan::short(w, 120)),
                    None => words(l.at, l.every, now),
                },
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Wednesday
    fn now() -> DateTime<Local> {
        Local.with_ymd_and_hms(2027, 1, 6, 14, 30, 0).unwrap()
    }
    fn at(w: &str) -> Option<(String, String)> {
        read(w, now()).map(|(t, e, rest)| (words(t.timestamp_millis(), e, now()), rest.to_owned()))
    }

    #[test]
    fn reads_a_time_at_the_start_only() {
        for (said, when, rest) in [
            ("in 20 minutes open Chrome", "today at 14:50", "open Chrome"),
            ("In half an hour, mute the PC", "today at 15:00", "mute the PC"),
            ("in 2 days open x", "8 Jan at 14:30", "open x"),
            ("at 9 open Chrome", "today at 21:00", "open Chrome"),
            ("at 9am open Chrome", "tomorrow at 09:00", "open Chrome"),
            ("at 4:15 pm, Open  My File", "today at 16:15", "Open  My File"),
            ("tonight at 8 play music", "today at 20:00", "play music"),
            ("tomorrow at 7:30 open mail", "tomorrow at 07:30", "open mail"),
            ("on friday at noon open x", "8 Jan at 12:00", "open x"),
            ("every day at 9 open mail", "every day at 09:00", "open mail"),
            ("every evening at 7 open x", "every day at 19:00", "open x"),
            ("every morning open x", "every day at 09:00", "open x"),
            ("every weekday at 18:05 do x", "every weekday at 18:05", "do x"),
            (
                "every monday and friday at 10 am do x",
                "every Mon, Fri at 10:00",
                "do x",
            ),
            ("every 2 hours check x", "every 2 hours", "check x"),
            ("every hour check x", "every hour", "check x"),
        ] {
            assert_eq!(at(said), Some((when.into(), rest.into())), "{said}");
        }
        for not in [
            "in calculator, switch to scientific",
            "book a table at 9",
            "at home open x",
            "every file in downloads must go",
            "every day open x",
            "every 1 minute do x",
            "in 3 folders make a file",
            "at 25:00 open x",
            "at 9:5 open x",
            "today at 9am open x",
            "open chrome",
            "",
        ] {
            assert_eq!(at(not), None, "{not}");
        }
    }

    #[test]
    fn a_daily_one_goes_on_and_a_single_one_goes() {
        let path = std::env::temp_dir().join(format!("orvyn-later-{}.bin", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let mut l = List::load(path.clone());
        let one = |id: &str, every| Later {
            id: id.into(),
            wish: "secret wish".into(),
            at: now().timestamp_millis(),
            every,
            when: None,
            since: 0,
        };
        l.add(one("a", Every::Once)).unwrap();
        l.add(one("b", Every::Days(0x7f, 14 * 60 + 30))).unwrap();
        assert_eq!(l.due(now().timestamp_millis()).len(), 2);
        l.passed("a", now());
        l.passed("b", now());
        assert!(l.due(now().timestamp_millis()).is_empty());
        if cfg!(windows) {
            let raw = std::fs::read(&path).unwrap();
            assert!(!raw.windows(6).any(|w| w == b"secret"));
            l = List::load(path.clone());
        }
        let s = l.shown(now());
        assert_eq!((s.len(), s[0].when.as_str()), (1, "every day at 14:30"));
        assert_eq!(l.all[0].at, (now() + Duration::days(1)).timestamp_millis());
        assert!(l.remove("b") && !l.remove("b"));
        let _ = std::fs::remove_file(path);
    }
}
