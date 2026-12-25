//! What Pilot's AI has cost today, and the most it may (D-0037-2). On this PC only.
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const CAP: f64 = 3.0;

#[derive(Serialize, Deserialize)]
struct Saved {
    cap: f64,
    day: String,
    usd: f64,
}

pub struct Purse {
    path: PathBuf,
    s: Saved,
    day: fn() -> String,
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

impl Purse {
    pub fn load(path: PathBuf) -> Self {
        Self::with(path, today)
    }
    pub fn with(path: PathBuf, day: fn() -> String) -> Self {
        let s = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<Saved>(&t).ok())
            .filter(|s| s.cap.is_finite() && s.usd.is_finite())
            .unwrap_or(Saved {
                cap: CAP,
                day: day(),
                usd: 0.0,
            });
        Self { path, s, day }
    }
    fn save(&self) {
        if let Some(d) = self.path.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(&self.path, serde_json::to_string(&self.s).unwrap_or_default());
    }
    pub fn today(&mut self) -> f64 {
        let d = (self.day)();
        if self.s.day != d {
            (self.s.day, self.s.usd) = (d, 0.0);
        }
        self.s.usd
    }
    pub fn cap(&self) -> f64 {
        self.s.cap
    }
    pub fn set_cap(&mut self, usd: f64) -> Result<(), String> {
        if !(0.0..=100.0).contains(&usd) {
            return Err("Between $0 and $100 a day".into());
        }
        self.s.cap = usd;
        self.save();
        Ok(())
    }
    pub fn check(&mut self) -> Result<(), String> {
        if self.today() >= self.s.cap {
            return Err(format!(
                "Today’s ${:.2} for Pilot is used up. It goes on tomorrow, or raise it in Pilot’s settings on the PC.",
                self.s.cap
            ));
        }
        Ok(())
    }
    pub fn spend(&mut self, usd: f64) {
        self.today();
        self.s.usd += usd.max(0.0);
        self.save();
    }
}
