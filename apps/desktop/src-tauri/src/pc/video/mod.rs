//! The live screen as video, straight from this PC to the phone or browser (spec 0039 step 2, ADR-0035). The offer and the
//! answer travel inside the sealed session, so whoever holds the PIN is the only one who can be at the other end; the video
//! and the taps then go directly, encrypted by WebRTC. Without a direct way, the pictures of spec 0021 go on.
mod encode;
mod screen;

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::Relaxed};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::bwe::{Bitrate, BweKind};
use str0m::change::SdpOffer;
use str0m::format::Codec;
use str0m::media::{Frequency, MediaKind, MediaTime, Mid};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, Input as Net, Output, Rtc, RtcConfig};

use super::deck::{Input, VideoSaid as Said};
use encode::{Coded, Encoder};
use screen::{Picture, Screen};

/// Tells a socket the address the world sees it at, and learns nothing else.
const STUN: &str = "stun.cloudflare.com:3478";
const FPS: u32 = 60;
const START_BPS: u32 = 5_000_000;
const MAX_BPS: u32 = 14_000_000;
const MIN_BPS: u32 = 400_000;
/// no way through by then: the pictures go on instead
const CONNECT_MAX: Duration = Duration::from_secs(12);

pub struct Answer {
    pub sdp: String,
    /// the part of all screens together that is shown: x, y, width, height, 0..1
    pub area: [f64; 4],
    /// who makes the pictures small: the card, or Windows
    pub by: &'static str,
}

/// The video lasts as long as this.
pub struct Live(Arc<Shared>);
impl Drop for Live {
    fn drop(&mut self) {
        self.0.stop.store(true, Relaxed);
    }
}

#[derive(Default)]
struct Shared {
    stop: AtomicBool,
    on: AtomicBool,
    key: AtomicBool,
    bps: AtomicU32,
    /// pictures made and not sent yet
    waiting: AtomicUsize,
}

enum Comes {
    Packet {
        from: SocketAddr,
        to: SocketAddr,
        data: Vec<u8>,
    },
    Picture(Coded, Instant),
    /// where the other side may be, found a little later
    There(Candidate),
    Broken,
}

pub fn start(
    offer: &str,
    wide: u32,
    area: impl Fn(windows::Win32::Foundation::RECT) -> [f64; 4],
    said: Box<dyn Fn(Said) + Send>,
) -> Result<(Answer, Live), String> {
    static CRYPTO: std::sync::Once = std::sync::Once::new();
    CRYPTO.call_once(|| str0m::crypto::from_feature_flags().install_process_default());

    let (offer, names) = hidden(offer);
    let offer = SdpOffer::from_sdp_string(&offer).map_err(|_| "That wasn’t a video offer".to_owned())?;
    let mut rtc = RtcConfig::new()
        .clear_codecs()
        .enable_h264(true)
        .enable_bwe(Some(Bitrate::from(u64::from(START_BPS))))
        .set_send_buffer_video(3000)
        .build(Instant::now());

    let shared = Arc::new(Shared::default());
    shared.bps.store(START_BPS, Relaxed);
    shared.key.store(true, Relaxed);
    let live = Live(shared.clone());
    let (tx, rx) = channel();

    for n in names {
        look_up(n, tx.clone());
    }
    let (size, sized) = channel();
    let (sh, out) = (shared.clone(), tx.clone());
    std::thread::Builder::new()
        .name("screen".into())
        .spawn(move || film(wide, &sh, &out, size))
        .map_err(|_| "The screen can’t be shown".to_owned())?;
    let sockets = sockets();
    if sockets.is_empty() {
        return Err("This PC has no network".into());
    }
    let seen = outside(&sockets);
    let (rect, by_whom) = sized
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "This screen can’t be sent as video".to_owned())?;

    let mut by = HashMap::new();
    for s in sockets {
        let Ok(at) = s.local_addr() else { continue };
        let Ok(c) = Candidate::host(at, "udp") else { continue };
        rtc.add_local_candidate(c);
        if let Some(c) = seen
            .get(&at)
            .and_then(|o| Candidate::server_reflexive(*o, at, "udp").ok())
        {
            rtc.add_local_candidate(c);
        }
        let Ok(reader) = s.try_clone() else { continue };
        let _ = reader.set_read_timeout(Some(Duration::from_millis(500)));
        let (sh, tx) = (shared.clone(), tx.clone());
        std::thread::spawn(move || read(&reader, at, &sh, &tx));
        by.insert(at, s);
    }
    let answer = rtc
        .sdp_api()
        .accept_offer(offer)
        .map_err(|_| "This browser’s video can’t be answered".to_owned())?;
    let sdp = answer.to_sdp_string();
    std::thread::Builder::new()
        .name("video".into())
        .spawn(move || {
            let _ = run(rtc, &by, &rx, &shared, &said);
            shared.stop.store(true, Relaxed);
            said(Said::Off);
        })
        .map_err(|_| "The video couldn’t start".to_owned())?;
    Ok((
        Answer {
            sdp,
            area: area(rect),
            by: by_whom,
        },
        live,
    ))
}

/// A browser hides its own addresses behind names. Those lines come out of the offer, to be looked up meanwhile.
fn hidden(offer: &str) -> (String, Vec<String>) {
    let (mut plain, mut names) = (String::new(), vec![]);
    for l in offer.lines() {
        if l.starts_with("a=candidate:") && l.split(' ').any(|w| w.ends_with(".local")) {
            names.push(l["a=".len()..].to_owned());
        } else {
            plain.push_str(l);
            plain.push_str("\r\n");
        }
    }
    names.truncate(8);
    (plain, names)
}

/// The address behind the name, asked of this network.
fn look_up(line: String, tx: Sender<Comes>) {
    std::thread::spawn(move || {
        let Some(name) = line.split(' ').find(|w| w.ends_with(".local")) else {
            return;
        };
        for a in (name, 9).to_socket_addrs().into_iter().flatten().take(4) {
            if let Ok(c) = Candidate::from_sdp_string(&line.replace(name, &a.ip().to_string())) {
                let _ = tx.send(Comes::There(c));
            }
        }
    });
}

// ------------------------------------------------------------------ the network

/// One for each address this PC has; a computer that is only reachable by IPv6 is reached by it.
fn sockets() -> Vec<UdpSocket> {
    addresses()
        .into_iter()
        .filter_map(|ip| UdpSocket::bind((ip, 0)).ok())
        .collect()
}

fn usable(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => !a.is_loopback() && !a.is_link_local() && !a.is_unspecified(),
        // worldwide ones only
        IpAddr::V6(a) => a.segments()[0] & 0xE000 == 0x2000,
    }
}

fn addresses() -> Vec<IpAddr> {
    use windows::Win32::NetworkManagement::IpHelper::*;
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR_IN, SOCKADDR_IN6};
    let mut out = vec![];
    unsafe {
        let mut n = 32 * 1024u32;
        let mut buf = vec![0u64; 0];
        let mut err = 111;
        while err == 111 && n < 1 << 20 {
            buf = vec![0u64; n as usize / 8 + 1];
            err = GetAdaptersAddresses(
                AF_UNSPEC.0.into(),
                GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_INCLUDE_GATEWAYS,
                None,
                Some(buf.as_mut_ptr().cast()),
                &mut n,
            );
        }
        if err != 0 {
            return out;
        }
        let mut a = buf.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        while !a.is_null() {
            let one = &*a;
            // without a way out it is some program's own (Docker, WSL)
            if one.OperStatus == IfOperStatusUp && !one.FirstGatewayAddress.is_null() {
                let mut u = one.FirstUnicastAddress;
                while !u.is_null() {
                    let s = (*u).Address.lpSockaddr;
                    match (*s).sa_family {
                        AF_INET => {
                            let v = &*s.cast::<SOCKADDR_IN>();
                            out.push(IpAddr::from(v.sin_addr.S_un.S_addr.to_ne_bytes()));
                        }
                        AF_INET6 => {
                            let v = &*s.cast::<SOCKADDR_IN6>();
                            out.push(IpAddr::from(v.sin6_addr.u.Byte));
                        }
                        _ => {}
                    }
                    u = (*u).Next;
                }
            }
            a = one.Next;
        }
    }
    out.retain(usable);
    out.truncate(8);
    out
}

/// What each IPv4 socket looks like from outside the router; the ones that got no answer soon are left out.
fn outside(sockets: &[UdpSocket]) -> HashMap<SocketAddr, SocketAddr> {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        let _ = tx.send(
            STUN.to_socket_addrs()
                .map(|a| a.collect::<Vec<_>>())
                .unwrap_or_default(),
        );
    });
    let servers = rx.recv_timeout(Duration::from_millis(500)).unwrap_or_default();
    let Some(server) = servers.into_iter().find(SocketAddr::is_ipv4) else {
        return HashMap::new();
    };
    std::thread::scope(|all| {
        let one = |s: &UdpSocket| {
            let at = s.local_addr().ok().filter(SocketAddr::is_ipv4)?;
            let id: [u8; 12] = super::seal::random();
            let mut ask = vec![0, 1, 0, 0, 0x21, 0x12, 0xA4, 0x42];
            ask.extend(id);
            s.set_read_timeout(Some(Duration::from_millis(150))).ok()?;
            let mut b = [0u8; 512];
            for _ in 0..3 {
                let _ = s.send_to(&ask, server);
                if let Ok((n, from)) = s.recv_from(&mut b) {
                    if let Some(a) = mapped(&b[..n], &id).filter(|_| from == server) {
                        return Some((at, a));
                    }
                }
            }
            None
        };
        let asked: Vec<_> = sockets.iter().map(|s| all.spawn(move || one(s))).collect();
        asked.into_iter().filter_map(|t| t.join().ok().flatten()).collect()
    })
}

/// XOR-MAPPED-ADDRESS (RFC 8489), IPv4.
fn mapped(b: &[u8], id: &[u8; 12]) -> Option<SocketAddr> {
    if b.len() < 20 || b[..2] != [1, 1] || b[8..20] != id[..] {
        return None;
    }
    let mut at = 20;
    while at + 4 <= b.len() {
        let kind = u16::from_be_bytes([b[at], b[at + 1]]);
        let len = u16::from_be_bytes([b[at + 2], b[at + 3]]) as usize;
        let v = b.get(at + 4..at + 4 + len)?;
        if kind == 0x20 && len >= 8 && v[1] == 1 {
            let port = u16::from_be_bytes([v[2], v[3]]) ^ 0x2112;
            let ip = [v[4] ^ 0x21, v[5] ^ 0x12, v[6] ^ 0xA4, v[7] ^ 0x42];
            return Some((ip, port).into());
        }
        at += 4 + len.div_ceil(4) * 4;
    }
    None
}

fn read(s: &UdpSocket, at: SocketAddr, shared: &Shared, tx: &Sender<Comes>) {
    let mut b = [0u8; 2048];
    while !shared.stop.load(Relaxed) {
        // errors here are "nothing yet" or "that port is closed" from one address of many
        if let Ok((n, from)) = s.recv_from(&mut b) {
            let data = b[..n].to_vec();
            if tx.send(Comes::Packet { from, to: at, data }).is_err() {
                return;
            }
        }
    }
}

// ------------------------------------------------------------------ the session

fn run(
    mut rtc: Rtc,
    sockets: &HashMap<SocketAddr, UdpSocket>,
    rx: &Receiver<Comes>,
    shared: &Shared,
    said: &(dyn Fn(Said) + Send),
) -> Result<(), str0m::RtcError> {
    let begun = Instant::now();
    let mut mid: Option<Mid> = None;
    while !shared.stop.load(Relaxed) {
        let until = loop {
            match rtc.poll_output()? {
                Output::Timeout(t) => break t,
                Output::Transmit(t) => {
                    if let Some(s) = sockets.get(&t.source) {
                        let _ = s.send_to(&t.contents, t.destination);
                    }
                }
                Output::Event(e) => match e {
                    Event::Connected => {
                        shared.key.store(true, Relaxed);
                        shared.on.store(true, Relaxed);
                        rtc.bwe()
                            .set_bitrate(Bitrate::from(u64::from(MIN_BPS)), Bitrate::from(u64::from(MAX_BPS)));
                        said(Said::On);
                    }
                    Event::MediaAdded(m) if m.kind == MediaKind::Video => mid = Some(m.mid),
                    Event::KeyframeRequest(_) => shared.key.store(true, Relaxed),
                    Event::EgressBitrateEstimate(BweKind::Twcc { estimate, .. }) => {
                        let b = (estimate.as_f64() * 0.85) as u32;
                        shared.bps.store(b.clamp(MIN_BPS, MAX_BPS), Relaxed);
                    }
                    Event::ChannelData(d) if d.data.len() < 16 * 1024 => {
                        if let Ok(i) = serde_json::from_slice::<Input>(&d.data) {
                            said(Said::Input(i));
                        }
                    }
                    Event::IceConnectionStateChange(IceConnectionState::Disconnected) | Event::Closed => return Ok(()),
                    _ => {}
                },
            }
        };
        if !shared.on.load(Relaxed) && begun.elapsed() > CONNECT_MAX {
            return Ok(());
        }
        let wait = until
            .saturating_duration_since(Instant::now())
            .min(Duration::from_millis(500));
        let next = if wait.is_zero() {
            rx.try_recv().ok()
        } else {
            match rx.recv_timeout(wait) {
                Ok(c) => Some(c),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
        };
        match next {
            None => rtc.handle_input(Net::Timeout(Instant::now()))?,
            Some(c) => match c {
                Comes::Packet { from, to, data } => {
                    if let Ok(contents) = data.as_slice().try_into() {
                        let i = Net::Receive(
                            Instant::now(),
                            Receive {
                                proto: Protocol::Udp,
                                source: from,
                                destination: to,
                                contents,
                            },
                        );
                        if rtc.accepts(&i) {
                            rtc.handle_input(i)?;
                        }
                    }
                }
                Comes::Picture(p, at) => {
                    shared.waiting.fetch_sub(1, Relaxed);
                    let media = MediaTime::new(
                        at.duration_since(begun).as_micros() as u64 * 9 / 100,
                        Frequency::NINETY_KHZ,
                    );
                    if let Some(w) = mid.and_then(|m| rtc.writer(m)) {
                        let pt = w
                            .payload_params()
                            .find(|p| p.spec().codec == Codec::H264)
                            .map(|p| p.pt());
                        if let Some(pt) = pt {
                            // shown as soon as it is there
                            w.playout_delay(MediaTime::ZERO, MediaTime::ZERO)
                                .write(pt, at, media, p.data)?;
                        }
                    }
                }
                Comes::There(c) => rtc.add_remote_candidate(c),
                Comes::Broken => return Ok(()),
            },
        }
    }
    let _ = rtc.close();
    while let Ok(Output::Transmit(t)) = rtc.poll_output() {
        if let Some(s) = sockets.get(&t.source) {
            let _ = s.send_to(&t.contents, t.destination);
        }
    }
    Ok(())
}

// ------------------------------------------------------------------ the pictures

fn film(
    wide: u32,
    shared: &Shared,
    out: &Sender<Comes>,
    size: Sender<(windows::Win32::Foundation::RECT, &'static str)>,
) {
    let Ok(mut s) = Screen::open(wide) else { return };
    let mut bps = shared.bps.load(Relaxed);
    let Ok(mut e) = Encoder::new(s.w, s.h, FPS, bps) else {
        return;
    };
    let _ = size.send((s.rect, e.name));
    let mut p = Picture {
        w: 0,
        h: 0,
        data: vec![],
    };
    let every = Duration::from_micros(1_000_000 / u64::from(FPS));
    let (mut last, mut changed) = (Instant::now(), Instant::now());
    let mut lost: Option<Instant> = None;
    while !shared.stop.load(Relaxed) {
        // kept current while nobody is connected yet, so the first picture is there at once
        let fresh = match s.next(12, &mut p) {
            Ok(f) => f,
            Err(_) => {
                // the sign-in screen, or another resolution
                if lost.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(600) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
                if let Ok(n) = Screen::open(wide) {
                    if (n.w, n.h) != (s.w, s.h) {
                        match Encoder::new(n.w, n.h, FPS, bps) {
                            Ok(n) => e = n,
                            Err(_) => break,
                        }
                    }
                    s = n;
                    lost = None;
                    shared.key.store(true, Relaxed);
                }
                continue;
            }
        };
        if !shared.on.load(Relaxed) || p.data.is_empty() {
            continue;
        }
        if fresh {
            changed = Instant::now();
        }
        // a still screen: a few more, which sharpen it, then one now and then
        let still = if changed.elapsed() < Duration::from_millis(600) {
            Duration::from_millis(100)
        } else {
            Duration::from_secs(1)
        };
        let key = shared.key.load(Relaxed);
        if !fresh && !key && last.elapsed() < still {
            continue;
        }
        if shared.waiting.load(Relaxed) > 2 {
            continue; // the network is behind; the next one is newer
        }
        if last.elapsed() < every {
            std::thread::sleep(every.saturating_sub(last.elapsed()));
        }
        let want = shared.bps.load(Relaxed);
        if want.abs_diff(bps) > bps / 10 {
            bps = want;
            e.bitrate(bps);
        }
        last = Instant::now();
        let Ok(made) = e.encode(&p.data, key) else {
            break;
        };
        if made.iter().any(|c| c.key) {
            shared.key.store(false, Relaxed);
        }
        for c in made {
            shared.waiting.fetch_add(1, Relaxed);
            if out.send(Comes::Picture(c, last)).is_err() {
                return;
            }
        }
    }
    let _ = out.send(Comes::Broken);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_its_address_from_a_stun_answer_and_nothing_else() {
        let id = [7u8; 12];
        let mut b = vec![1, 1, 0, 20, 0x21, 0x12, 0xA4, 0x42];
        b.extend(id);
        b.extend([0x80, 0x22, 0, 3, b'a', b'b', b'c', 0]); // the server's name, padded
        b.extend([0, 0x20, 0, 8, 0, 1, 0x12 ^ 0x21, 0x34 ^ 0x12]);
        b.extend([203 ^ 0x21, 0x12, 113 ^ 0xA4, 9 ^ 0x42]);
        assert_eq!(mapped(&b, &id), Some("203.0.113.9:4660".parse().unwrap()));
        assert_eq!(mapped(&b, &[8; 12]), None);
        for n in 0..b.len() {
            let _ = mapped(&b[..n], &id);
        }
    }

    #[test]
    fn hidden_names_are_taken_out_to_be_looked_up() {
        let o = "v=0\r\na=candidate:1 1 udp 1 some-name.local 5000 typ host\r\na=candidate:2 1 udp 1 192.0.2.1 5000 typ host\r\n";
        let (plain, names) = hidden(o);
        assert_eq!(plain, "v=0\r\na=candidate:2 1 udp 1 192.0.2.1 5000 typ host\r\n");
        assert_eq!(names, ["candidate:1 1 udp 1 some-name.local 5000 typ host"]);
        assert!(Candidate::from_sdp_string(&names[0].replace("some-name.local", "192.0.2.7")).is_ok());
    }

    #[test]
    fn only_addresses_others_can_reach() {
        for (a, ok) in [
            ("127.0.0.1", false),
            ("169.254.3.4", false),
            ("192.168.1.4", true),
            ("fe80::1", false),
            ("fd00::1", false),
            ("2401:4900::1", true),
        ] {
            assert_eq!(usable(&a.parse().unwrap()), ok, "{a}");
        }
    }
}
