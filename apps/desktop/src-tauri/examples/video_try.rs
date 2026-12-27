//! Answers one browser on this PC with the live screen, to measure it (spec 0038 step 2).
//! `video_try <port>`: POST an offer to it, get `{sdp, area, by}`; only the pointer is moved, nothing pressed.
#[cfg(windows)]
fn main() {
    use orvyn_desktop::pc::deck::{Hands, Input, VideoSaid, Windows};
    use std::io::{BufRead, BufReader, Read, Write};
    let port = std::env::args().nth(1).unwrap_or_else(|| "47811".into());
    let net = std::net::TcpListener::bind(format!("127.0.0.1:{port}")).expect("port");
    let mut live = None;
    for mut c in net.incoming().flatten() {
        let mut r = BufReader::new(c.try_clone().unwrap());
        let (mut line, mut len) = (String::new(), 0);
        while r.read_line(&mut line).is_ok_and(|n| n > 2) {
            if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                len = n.trim().parse().unwrap_or(0);
            }
            line.clear();
        }
        let mut body = vec![0; len];
        let _ = r.read_exact(&mut body);
        let mut out = String::new();
        if len > 0 {
            let t = std::time::Instant::now();
            let said = |s: VideoSaid| match s {
                VideoSaid::On => println!("on"),
                VideoSaid::Input(i) => {
                    if matches!(i, Input::Move { .. }) {
                        let _ = Windows.input(&i);
                    }
                }
                VideoSaid::Off => println!("off"),
            };
            match Windows.video(&String::from_utf8_lossy(&body), 1920, Box::new(said)) {
                Ok(v) => {
                    println!("answered in {:?} by {}", t.elapsed(), v.by);
                    out = serde_json::json!({ "sdp": v.sdp, "area": v.area, "by": v.by }).to_string();
                    live = Some(v.live);
                }
                Err(e) => println!("no: {e}"),
            }
        }
        let _ = write!(
            c,
            "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}",
            out.len()
        );
    }
    drop(live);
}
#[cfg(not(windows))]
fn main() {}
