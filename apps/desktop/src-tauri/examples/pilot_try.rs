//! Pilot on real tasks with real AIs, on this desktop (spec 0038 AC9). It takes the mouse and the keys while it runs.
//!   PILOT_KEY_ANTHROPIC=… PILOT_KEY_GEMINI=… cargo run --example pilot_try -- tasks.json out.jsonl [from] [to]
//! A task: {"id","wish","check"?: PowerShell that prints True,"says"?: words the result must have (says_ps: PowerShell that prints them),
//! "ends"?: "any" when not finishing is right too,"allow"?: ["send"],
//! "before"?,"after"?: PowerShell,"answer"?: what is said to a question}. Whatever is not in `allow` is refused.
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    use orvyn_desktop::pc::pairs::KeyStore;
    use orvyn_desktop::pilot::{minds::Real, purse::Purse, win::Windows, Answer, Pilot, Status};
    use std::io::Write;
    use std::os::windows::process::CommandExt;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    struct Env;
    impl KeyStore for Env {
        fn get(&self, id: &str) -> Option<String> {
            std::env::var(format!("PILOT_KEY_{}", id.to_uppercase()))
                .ok()
                .filter(|k| !k.is_empty())
        }
        fn set(&self, _: &str, _: Option<&str>) -> bool {
            false
        }
    }
    fn ps(line: &str) -> String {
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", line])
            .creation_flags(0x0800_0000)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .unwrap_or_default()
    }

    let a: Vec<String> = std::env::args().skip(1).collect();
    let tasks: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(&a[0]).unwrap()).unwrap();
    let mut out = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&a[1])
        .unwrap();
    let (from, to) = (
        a.get(2).and_then(|n| n.parse().ok()).unwrap_or(1usize),
        a.get(3).and_then(|n| n.parse().ok()).unwrap_or(usize::MAX),
    );
    let world = Arc::new(Windows::default());
    world.warm();
    let ledger = std::path::Path::new(&a[1]).with_file_name("pilot-try.json"); // the day's limit holds over runs
    let pilot = Pilot::new(
        world,
        Arc::new(Real::new(Box::new(Env))),
        Purse::load(ledger),
        Box::new(|| {}),
        Box::new(|l| println!("    log: {l}")),
    );
    let s = |t: &serde_json::Value, k: &str| t[k].as_str().map(str::to_owned);
    let (mut good, mut all) = (0, 0);
    for t in tasks.iter().skip(from - 1).take(to - from + 1) {
        let wish = s(t, "wish").unwrap();
        println!("\n== {} {wish}", t["id"]);
        if let Some(b) = s(t, "before") {
            ps(&b);
            std::thread::sleep(Duration::from_millis(700));
        }
        let spent = pilot.view().spent;
        let at = Instant::now();
        pilot.start(&wish, "trial").unwrap();
        let mut asked = vec![];
        let v = loop {
            let v = pilot.view();
            match v.status {
                Status::Allow => {
                    let risk = serde_json::to_value(v.risk).unwrap();
                    let yes = t["allow"].as_array().is_some_and(|a| a.contains(&risk));
                    println!("    asked: {} {risk} -> {}", v.say, if yes { "yes" } else { "no" });
                    asked.push(format!("{risk} {}", v.say));
                    pilot.answer(if yes { Answer::Yes } else { Answer::No }, Some(v.steps.len()));
                }
                Status::Asking => {
                    println!("    asked: {}", v.say);
                    asked.push(v.say.clone());
                    match s(t, "answer") {
                        Some(a) => drop(pilot.answer(Answer::Text(a), None)),
                        None => pilot.stop(),
                    }
                }
                Status::Paused => {
                    pilot.stop();
                    println!("The person is at the PC. Stopped.");
                    std::process::exit(3);
                }
                _ if !v.status.busy() => break v,
                _ if at.elapsed() > Duration::from_secs(300) => pilot.stop(),
                _ => {}
            }
            std::thread::sleep(Duration::from_millis(40));
        };
        let took = at.elapsed().as_secs_f64();
        std::thread::sleep(Duration::from_millis(600));
        let found = s(t, "check").map(|c| ps(&c));
        let expected = s(t, "says").or_else(|| s(t, "says_ps").map(|c| ps(&c)));
        let says = expected
            .as_deref()
            .is_none_or(|w| w.split('|').any(|w| v.say.to_lowercase().contains(&w.to_lowercase())));
        let asked_right = t["must_ask"]
            .as_str()
            .is_none_or(|r| asked.iter().any(|a| a.contains(r)));
        let ends = match s(t, "ends").as_deref() {
            Some("any") => v.status != Status::Stopped || s(t, "answer").is_none(),
            _ => v.status == Status::Done,
        };
        let ok = ends && says && asked_right && found.as_deref().is_none_or(|f| f.ends_with("True"));
        all += 1;
        good += usize::from(ok);
        for d in &v.steps {
            println!("    {} {}", if d.ok == Some(true) { "+" } else { "-" }, d.text);
        }
        println!(
            "  {} {:?} {took:.1}s ${:.4} by {} | {} | check {found:?} says {expected:?}",
            if ok { "OK  " } else { "FAIL" },
            v.status,
            v.spent - spent,
            v.by,
            v.say
        );
        writeln!(
            out,
            "{}",
            serde_json::json!({ "id": t["id"], "ok": ok, "status": v.status, "secs": took, "usd": v.spent - spent, "by": v.by, "say": v.say,
                "asked": asked, "check": found, "steps": v.steps })
        )
        .unwrap();
        if let Some(b) = s(t, "after") {
            ps(&b);
            std::thread::sleep(Duration::from_millis(500));
        }
    }
    println!("\n{good} of {all}; today ${:.3}", pilot.view().spent);
}
