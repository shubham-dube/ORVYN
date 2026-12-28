//! The tray companion: connect through the web app, then stay quietly in the tray delivering notifications.
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{mpsc, Mutex};

use crate::activity::{Queue, Sample, Tracker};
use crate::api::{ApiError, Client, DeviceInfo};
use crate::capture::{self, Kept, Kind, Typed, Waiting};
use crate::jobos::{self, JobOs};
use crate::live::{self, LiveEvent, Notification, ServerMessage};
use crate::loopback::Loopback;
use crate::notify::{self, Choice, Shown};
use crate::pc::pairs::{KeyringKeys, Pairs};
use crate::pc::{Event as PcEvent, Remote};
use crate::pilot::{minds::Provider, Answer, Pilot, Status, View};
use crate::pkce::Pkce;
use crate::quickadd::{Hlc, Prefs, SHORTCUTS};
use crate::store::{KeyringStore, MemoryStore, TokenStore};
use crate::watch::Watcher;

pub const API_URL: &str = match option_env!("ORVYN_API_URL") {
    Some(u) => u,
    None => "https://api.orvyn.dubey.app",
};
pub const WEB_URL: &str = match option_env!("ORVYN_WEB_URL") {
    Some(u) => u,
    None => "https://orvyn.dubey.app",
};

struct State {
    client: Arc<Client>,
    live_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    connecting: AtomicBool,
    live: AtomicBool,
    /// unix seconds until which toasts are held back ("pause for an hour")
    paused_until: AtomicI64,
    items: Items,
    hlc: std::sync::Mutex<Hlc>,
    prefs_path: std::path::PathBuf,
    shown: std::sync::Mutex<Shown>,
    tracker: std::sync::Mutex<Tracker>,
    queue: Mutex<Queue>,
    /// looking at the PC while this is here
    watcher: std::sync::Mutex<Option<Watcher>>,
    samples: mpsc::Sender<Sample>,
    /// this PC from my other devices
    remote: Arc<Remote>,
    outgoing: live::Outgoing,
    /// works this PC for me; Windows only
    pilot: Option<PilotHere>,
    /// typed while offline
    waiting: Mutex<Waiting>,
    jobos: Arc<std::sync::Mutex<JobOs>>,
}

/// A build I am trying out never uses the sign-in of the installed app.
const PROFILE: &str = if cfg!(debug_assertions) { "dev" } else { "default" };

struct PilotHere {
    it: Arc<Pilot>,
    minds: Arc<crate::pilot::minds::Real>,
}

struct Items {
    status: MenuItem<Wry>,
    connect: MenuItem<Wry>,
    test: MenuItem<Wry>,
    /// while a terminal session is open
    end: MenuItem<Wry>,
    jobos: MenuItem<Wry>,
    track: CheckMenuItem<Wry>,
    pause: CheckMenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    /// one per suggested shortcut, then "Off"
    shortcuts: Vec<CheckMenuItem<Wry>>,
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn device() -> DeviceInfo {
    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "PC".into());
    let platform = if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    DeviceInfo {
        name: format!("ORVYN on {host}"),
        platform: platform.into(),
        app_version: env!("CARGO_PKG_VERSION").into(),
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // a second launch just opens ORVYN
            let _ = app.opener().open_url(WEB_URL, None::<&str>);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if PILOT_SHORTCUT.parse().is_ok_and(|p: Shortcut| p == *shortcut) {
                            ask_pilot(app);
                        } else {
                            show_quick_add(app);
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            quick_add,
            quick_add_hide,
            pc_state,
            pc_set_on,
            pc_set_pin,
            pc_pair,
            pc_remove,
            pc_unlock,
            pc_end,
            pilot_view,
            pilot_start,
            pilot_do,
            pilot_answer,
            pilot_key,
            pilot_cap,
            pilot_drop,
            pilot_learned
        ])
        .setup(|app| {
            let store: Arc<dyn TokenStore> = match KeyringStore::new(PROFILE) {
                Ok(s) => Arc::new(s),
                Err(_) => Arc::new(MemoryStore::default()), // no keychain: works until quit, never written to disk
            };
            let h = app.handle();
            let prefs_path = app
                .path()
                .app_config_dir()
                .map(|d| d.join("prefs.json"))
                .unwrap_or_default();
            notify::register(h);
            let prefs = Prefs::load(&prefs_path);
            let current = prefs.shortcut().map(str::to_owned);
            let mut shortcuts = vec![];
            for (i, sc) in SHORTCUTS.iter().enumerate() {
                shortcuts.push(CheckMenuItem::with_id(
                    h,
                    format!("sc:{i}"),
                    sc,
                    true,
                    current.as_deref() == Some(*sc),
                    None::<&str>,
                )?);
            }
            shortcuts.push(CheckMenuItem::with_id(
                h,
                "sc:off",
                "Off",
                true,
                current.is_none(),
                None::<&str>,
            )?);
            let items = Items {
                status: MenuItem::with_id(h, "status", "Not connected", false, None::<&str>)?,
                connect: MenuItem::with_id(h, "connect", "Connect to ORVYN…", true, None::<&str>)?,
                jobos: MenuItem::with_id(h, "jobos-status", "JobOS", false, None::<&str>)?,
                end: MenuItem::with_id(h, "pc-end", "No terminal session open", false, None::<&str>)?,
                test: MenuItem::with_id(h, "test", "Send a test notification", false, None::<&str>)?,
                pause: CheckMenuItem::with_id(h, "pause", "Pause notifications for 1 hour", true, false, None::<&str>)?,
                track: CheckMenuItem::with_id(
                    h,
                    "track",
                    "Track my day on this PC",
                    true,
                    prefs.track.unwrap_or(true),
                    None::<&str>,
                )?,
                autostart: CheckMenuItem::with_id(
                    h,
                    "autostart",
                    "Start with Windows",
                    true,
                    app.autolaunch().is_enabled().unwrap_or(false),
                    None::<&str>,
                )?,
                shortcuts,
            };
            let open = MenuItem::with_id(h, "open", "Open ORVYN", true, None::<&str>)?;
            let day = MenuItem::with_id(h, "day", "My day", true, None::<&str>)?;
            let pc = MenuItem::with_id(h, "pc", "This PC from my phone…", true, None::<&str>)?;
            let pilot_item = MenuItem::with_id(
                h,
                "pilot",
                format!("Pilot: do it for me…  {PILOT_SHORTCUT}"),
                cfg!(windows),
                None::<&str>,
            )?;
            let add = MenuItem::with_id(h, "add", "Add to Today…", true, None::<&str>)?;
            let shortcut_refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = items
                .shortcuts
                .iter()
                .map(|i| i as &dyn tauri::menu::IsMenuItem<Wry>)
                .collect();
            let shortcut_menu = Submenu::with_items(h, "Quick add shortcut", true, &shortcut_refs)?;
            let clip = MenuItem::with_id(h, "drop-clip", "Drop the clipboard", true, None::<&str>)?;
            let snip = MenuItem::with_id(h, "drop-snip", "Drop a snip of the screen", true, None::<&str>)?;
            let (jo, js, jx, jf) = (
                MenuItem::with_id(h, "jobos-open", "Open", true, None::<&str>)?,
                MenuItem::with_id(h, "jobos-start", "Start", true, None::<&str>)?,
                MenuItem::with_id(h, "jobos-stop", "Stop", true, None::<&str>)?,
                MenuItem::with_id(h, "jobos-folder", "Choose its folder…", true, None::<&str>)?,
            );
            let jobos_menu = Submenu::with_items(h, "JobOS", true, &[&items.jobos, &jo, &js, &jx, &jf])?;
            let quit = MenuItem::with_id(h, "quit", "Quit", true, None::<&str>)?;
            let sep = || PredefinedMenuItem::separator(h);
            let menu = Menu::with_items(
                h,
                &[
                    &items.status,
                    &sep()?,
                    &open,
                    &day,
                    &add,
                    &clip,
                    &snip,
                    &shortcut_menu,
                    &items.connect,
                    &items.test,
                    &sep()?,
                    &pilot_item,
                    &pc,
                    &items.end,
                    &jobos_menu,
                    &sep()?,
                    &items.track,
                    &items.pause,
                    &items.autostart,
                    &sep()?,
                    &quit,
                ],
            )?;
            TrayIconBuilder::with_id("orvyn")
                .icon(app.default_window_icon().cloned().expect("app icon"))
                .tooltip("ORVYN")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, e| on_menu(app.clone(), e.id().as_ref()))
                .build(app)?;

            let dir = prefs_path.parent().map(std::path::Path::to_owned).unwrap_or_default();
            let (samples, looks) = mpsc::channel(16);
            let (frames, outgoing) = mpsc::unbounded_channel();
            let (pc_events, mut happened) = mpsc::unbounded_channel::<PcEvent>();
            let remote = Remote::new(
                Pairs::load(dir.join("pc.json"), Box::new(KeyringKeys("pc-pair"))),
                dir.join("terminal-log.txt"),
                std::env::var("COMPUTERNAME").unwrap_or_else(|_| "My PC".into()),
                frames,
                Box::new(move |e| {
                    let _ = pc_events.send(e);
                }),
                Box::new(|| chrono::Utc::now().timestamp_millis()),
                hands(),
            );
            let (pilot_changed, mut pilot_news) = mpsc::unbounded_channel::<()>();
            let pilot = pilot_here(&dir, pilot_changed, &remote);
            let state = Arc::new(State {
                pilot,
                shown: std::sync::Mutex::new(Shown::load(&dir.join("shown.json"))),
                tracker: std::sync::Mutex::default(),
                queue: Mutex::new(Queue::load(&dir.join("activity.json"))),
                watcher: std::sync::Mutex::new(None),
                samples,
                remote: remote.clone(),
                waiting: Mutex::new(Waiting::load(&dir.join("waiting.json"))),
                jobos: Arc::default(),
                outgoing: Arc::new(Mutex::new(outgoing)),
                client: Arc::new(Client::new(API_URL, store)),
                live_task: Mutex::new(None),
                connecting: AtomicBool::new(false),
                live: AtomicBool::new(false),
                paused_until: AtomicI64::new(0),
                items,
                hlc: std::sync::Mutex::new(Hlc::new(&format!("win{}", std::process::id()))),
                prefs_path,
            });
            app.manage(state.clone());
            if let Some(p) = &state.pilot {
                let client = state.client.clone();
                let coder = remote.clone();
                p.it.set_code(Box::new(move |job, dir| coder.code(job, dir)));
                let teller = state.clone();
                p.it.set_tell(Box::new(move |n| {
                    let what = serde_json::to_value(n).unwrap_or_default();
                    tauri::async_runtime::spawn(pc_done(teller.clone(), what));
                }));
                let clock = p.it.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_secs(3));
                    clock.tick(chrono::Local::now());
                });
                p.it.set_apply(Box::new(move |links| {
                    tauri::async_runtime::block_on(to_apply(&client, links))
                }));
            }
            tauri::async_runtime::spawn(record(state.clone(), looks));
            tauri::async_runtime::spawn(remote.run());
            let (pc_app, pc_state) = (app.handle().clone(), state.clone());
            tauri::async_runtime::spawn(async move {
                while let Some(e) = happened.recv().await {
                    pc_event(&pc_app, &pc_state, e);
                }
            });

            let (pi_app, pi_state) = (app.handle().clone(), state.clone());
            tauri::async_runtime::spawn(async move {
                while pilot_news.recv().await.is_some() {
                    while pilot_news.try_recv().is_ok() {} // the newest is enough
                    pilot_event(&pi_app, &pi_state);
                }
            });
            if cfg!(windows) && app.global_shortcut().register(PILOT_SHORTCUT).is_err() {
                eprintln!("{PILOT_SHORTCUT} is taken by another app: open Pilot from the tray");
            }

            // the quick-add box: made once, hidden until the shortcut (or the tray) asks for it
            let qa = WebviewWindowBuilder::new(app, "quick-add", WebviewUrl::App("quick-add.html".into()))
                .title("Add to Today")
                .inner_size(560.0, 132.0)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .center()
                .build()?;
            let qa2 = qa.clone();
            qa.on_window_event(move |e| {
                if let WindowEvent::Focused(false) = e {
                    let _ = qa2.hide(); // clicking away closes it, like a launcher
                }
            });
            if let Some(sc) = current {
                if let Err(e) = app.global_shortcut().register(sc.as_str()) {
                    eprintln!("quick add shortcut {sc} unavailable: {e}"); // taken by another app: pick another
                }
            }
            if state.client.has_session() {
                start_live(app.handle().clone(), state);
            } else {
                refresh_menu(&state);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("ORVYN failed to start")
        .run(|_app, event| {
            // no windows: keep running in the tray when the (non-existent) last window closes
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = event {
                api.prevent_exit();
            }
        });
}

fn state(app: &AppHandle) -> Arc<State> {
    app.state::<Arc<State>>().inner().clone()
}

fn on_menu(app: AppHandle, id: &str) {
    let s = state(&app);
    match id {
        "open" => {
            let _ = app.opener().open_url(WEB_URL, None::<&str>);
        }
        "pilot" => ask_pilot(&app),
        "connect" if s.client.has_session() => {
            tauri::async_runtime::spawn(async move {
                stop_live(&s).await;
                stop_tracking(&s);
                let _ = flush(&s).await; // what was recorded is the person's: it goes before they leave
                s.client.sign_out().await;
                leave(&s).await;
                refresh_menu(&s);
            });
        }
        "connect" => {
            tauri::async_runtime::spawn(connect(app.clone(), s));
        }
        "test" => {
            tauri::async_runtime::spawn(async move {
                let _ = s
                    .client
                    .call::<serde_json::Value>(
                        reqwest::Method::POST,
                        "/notifications/test",
                        Some(serde_json::json!({})),
                    )
                    .await;
            });
        }
        "day" => {
            let _ = app.opener().open_url(format!("{WEB_URL}/day"), None::<&str>);
        }
        "track" => {
            let mut p = Prefs::load(&s.prefs_path);
            let on = !p.track.unwrap_or(true);
            p.track = Some(on);
            let _ = p.save(&s.prefs_path);
            let _ = s.items.track.set_checked(on);
            if on {
                start_tracking(&s);
            } else {
                stop_tracking(&s);
                tauri::async_runtime::spawn(async move {
                    let _ = flush(&s).await;
                });
            }
        }
        "pause" => {
            let until = if s.paused_until.load(Ordering::Relaxed) > now() {
                0
            } else {
                now() + 3600
            };
            s.paused_until.store(until, Ordering::Relaxed);
            let _ = s.items.pause.set_checked(until > 0);
        }
        "autostart" => {
            let al = app.autolaunch();
            let on = !al.is_enabled().unwrap_or(false);
            let _ = if on { al.enable() } else { al.disable() };
            let _ = s.items.autostart.set_checked(al.is_enabled().unwrap_or(false));
        }
        "quit" => {
            tauri::async_runtime::spawn(async move {
                stop_tracking(&s);
                let _ = tokio::time::timeout(Duration::from_secs(3), flush(&s)).await;
                app.exit(0);
            });
        }
        "pc" => show_pc(&app),
        "pc-end" => s.remote.end_all("ended"),
        "drop-clip" => {
            tauri::async_runtime::spawn(drop_clipboard(app.clone(), s, false));
        }
        "drop-snip" => {
            tauri::async_runtime::spawn(drop_clipboard(app.clone(), s, true));
        }
        id if id.starts_with("jobos-") => jobos_menu(&app, &s, id),
        "add" => show_quick_add(&app),
        id if id.starts_with("sc:") => set_shortcut(&app, &s, id),
        _ => {}
    }
}

fn show_quick_add(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick-add") {
        let _ = w.center();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit("quick-add:open", ());
    }
}

/// The person picks the shortcut (or Off) from the tray; it's remembered for next time.
fn set_shortcut(app: &AppHandle, s: &State, id: &str) {
    let choice = id
        .strip_prefix("sc:")
        .and_then(|i| i.parse::<usize>().ok())
        .and_then(|i| SHORTCUTS.get(i));
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut ok = true;
    if let Some(sc) = choice {
        ok = gs.register(*sc).is_ok();
    }
    let chosen = if ok { choice.map(|c| c.to_string()) } else { None };
    let mut p = Prefs::load(&s.prefs_path);
    p.quick_add_shortcut = Some(chosen.clone().unwrap_or_default());
    let _ = p.save(&s.prefs_path);
    for (i, item) in s.items.shortcuts.iter().enumerate() {
        let on = match &chosen {
            Some(c) => SHORTCUTS.get(i) == Some(&c.as_str()),
            None => i == SHORTCUTS.len(),
        };
        let _ = item.set_checked(on);
    }
    if !ok {
        let _ = s
            .items
            .status
            .set_text("That shortcut is taken by another app — pick another");
    }
}

/// From the quick-add box: parse and save; the box shows the answer.
#[tauri::command]
async fn quick_add(
    app: AppHandle,
    text: String,
    kind: Option<String>,
    fields: Option<serde_json::Value>,
) -> Result<String, String> {
    let s = state(&app);
    let text = text.trim().to_owned();
    if text.is_empty() {
        return Err("Type something first".into());
    }
    if !s.client.has_session() {
        return Err("Connect ORVYN first (tray menu)".into());
    }
    // spec 0028: the page routed the words (understood.js) and names what to save; "ask" opens the Assistant
    let named = kind.as_deref().and_then(Kind::named);
    let read = match (kind.as_deref(), named) {
        (Some("ask"), _) => Some(Typed::Find(text.as_str())),
        (_, Some(k)) => Some(Typed::Save(k, text.as_str())),
        _ => capture::read(&text),
    };
    let (kind, words) = match read {
        Some(Typed::Save(k, w)) => (k, w),
        Some(Typed::Find(q)) => {
            let q: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
            let _ = app
                .opener()
                .open_url(format!("{WEB_URL}/assistant?q={q}"), None::<&str>);
            return Ok("Looking in ORVYN".into());
        }
        None => return Err("Type something first".into()),
    };
    let k = Kept::new(kind, words, chrono::Utc::now().timestamp_millis()).with_fields(fields);
    match k.save(&s.client, &s.hlc).await {
        Err(ApiError::Offline) => {
            if s.waiting.lock().await.add(k) {
                Ok("Kept here; saved when you’re back online".into())
            } else {
                Err("Couldn’t reach ORVYN, or keep it here".into())
            }
        }
        other => other.map_err(|e| match e {
            crate::api::ApiError::SignedOut => "Connect ORVYN again (tray menu)".to_owned(),
            crate::api::ApiError::Http { code, .. } if code == "forbidden" || code.contains("not_enabled") => {
                match kind {
                    Kind::Task => "Today isn’t switched on for you".to_owned(),
                    Kind::Money => "Money isn’t switched on for you".to_owned(),
                    Kind::Drop => "Drop isn’t switched on for you".to_owned(),
                    Kind::Note => "Library isn’t switched on for you".to_owned(),
                    Kind::Event => "Today isn’t switched on for you".to_owned(),
                }
            }
            ApiError::Http { code, .. } if code == "no_amount" => "How much? No amount was found".to_owned(),
            ApiError::Http { code, .. } if code == "no_time" => "When? No time was found".to_owned(),
            _ => "That didn’t save — try again".to_owned(),
        }),
    }
}

#[tauri::command]
fn quick_add_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window("quick-add") {
        let _ = w.hide();
    }
}

/// System browser → /connect → approve → loopback receives the code → redeem with our verifier.
async fn connect(app: AppHandle, s: Arc<State>) {
    if s.connecting.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = s.items.status.set_text("Waiting for approval in your browser…");
    let result: Result<(), String> = async {
        let lb = Loopback::bind().await.map_err(|e| e.to_string())?;
        let p = Pkce::new();
        let mut url = url::Url::parse(WEB_URL)
            .map_err(|e| e.to_string())?
            .join("/connect")
            .map_err(|e| e.to_string())?;
        url.query_pairs_mut()
            .append_pair("redirect_uri", &lb.redirect_uri)
            .append_pair("code_challenge", &p.challenge)
            .append_pair("state", &p.state);
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|e| e.to_string())?;
        let code = lb
            .wait_for_code(&p.state, Duration::from_secs(300))
            .await
            .map_err(|e| e.to_string())?;
        s.client
            .redeem(&code, &p.verifier, &device())
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    .await;
    s.connecting.store(false, Ordering::SeqCst);
    match result {
        Ok(()) => start_live(app, s),
        Err(_) => {
            refresh_menu(&s);
            let _ = s.items.status.set_text("Couldn’t connect — try again");
        }
    }
}

fn start_live(app: AppHandle, s: Arc<State>) {
    refresh_menu(&s);
    if Prefs::load(&s.prefs_path).track.unwrap_or(true) {
        start_tracking(&s);
    }
    let (tx, mut rx) = mpsc::channel::<LiveEvent>(64);
    let client = s.client.clone();
    let st = s.clone();
    tauri::async_runtime::spawn(async move {
        let task = tauri::async_runtime::spawn(live::run(client, tx, st.outgoing.clone()));
        *st.live_task.lock().await = Some(task);
        let mut again = tokio::time::interval(CATCH_UP_EVERY);
        again.tick().await; // the first tick is at once; connecting catches up
        loop {
            let ev = tokio::select! {
                ev = rx.recv() => match ev { Some(ev) => ev, None => break },
                _ = again.tick() => {
                    catch_up(&app, &st).await;
                    continue;
                }
            };
            match ev {
                LiveEvent::Connected => {
                    st.live.store(true, Ordering::Relaxed);
                    send_waiting(&app, &st).await;
                    catch_up(&app, &st).await;
                }
                LiveEvent::Disconnected => {
                    st.live.store(false, Ordering::Relaxed);
                    st.remote.end_all("gone"); // the shells go on
                }
                LiveEvent::SignedOut => {
                    st.live.store(false, Ordering::Relaxed);
                    st.client.forget().await;
                    leave(&st).await;
                }
                LiveEvent::Message(ServerMessage::SessionRevoked) => {
                    stop_live(&st).await;
                    st.client.forget().await;
                    leave(&st).await;
                }
                LiveEvent::Message(ServerMessage::NotifyNew { notification }) => pop(&app, &st, &notification),
                LiveEvent::Message(ServerMessage::NotifyRead { id } | ServerMessage::NotifyDismissed { id }) => {
                    notify::clear(&app, &id)
                }
                LiveEvent::Message(ServerMessage::Pc { from, s, d }) => {
                    // checking the PIN takes a moment, on purpose
                    tokio::task::block_in_place(|| st.remote.handle(&from, &s, &d));
                    continue;
                }
                LiveEvent::Message(_) => {}
            }
            refresh_menu(&st);
        }
    });
}

/// After quiet hours and after a pause too, not only after a lost connection.
const CATCH_UP_EVERY: Duration = Duration::from_secs(15 * 60);
/// A long absence shows the newest ones and says how many more wait.
const CATCH_UP_MAX: usize = 5;

#[derive(serde::Deserialize)]
struct Missed {
    items: Vec<Notification>,
    /// read or dismissed elsewhere meanwhile
    #[serde(default)]
    cleared: Vec<String>,
    until: String,
}

/// Whatever arrived while this PC slept or was offline, each once (spec 0021 #5).
async fn catch_up(app: &AppHandle, s: &Arc<State>) {
    if s.paused_until.load(Ordering::Relaxed) > now() {
        return; // comes when the pause ends
    }
    let path = {
        let shown = s.shown.lock().unwrap();
        let q: String = match shown.since() {
            Some(t) => url::form_urlencoded::Serializer::new(String::new())
                .append_pair("since", t)
                .finish(),
            None => String::new(),
        };
        format!("/notifications/missed?{q}")
    };
    let Ok(m) = s.client.call::<Missed>(reqwest::Method::GET, &path, None).await else {
        return; // asked again later from the same moment
    };
    for id in &m.cleared {
        notify::clear(app, id);
    }
    let new: Vec<_> = {
        let mut shown = s.shown.lock().unwrap();
        shown.set_since(m.until);
        m.items.into_iter().filter(|n| shown.first(n)).collect()
    };
    let (urgent, rest): (Vec<_>, Vec<_>) = new.into_iter().partition(|n| n.alarm || n.priority == "urgent");
    let more = rest.len().saturating_sub(CATCH_UP_MAX);
    if more > 0 {
        toast(
            app,
            s,
            &note(
                &format!("{more} more while you were away"),
                "Open the inbox to see them.",
                "/",
            ),
        );
    }
    for n in rest.iter().skip(more).chain(&urgent) {
        toast(app, s, n);
    }
}

/// One that just arrived. Paused ones aren't marked as shown, so they come when the pause ends.
fn pop(app: &AppHandle, s: &Arc<State>, n: &Notification) {
    let paused = s.paused_until.load(Ordering::Relaxed) > now() && n.priority != "urgent";
    if !n.silent && !paused && s.shown.lock().unwrap().first(n) {
        toast(app, s, n);
    }
}

/// A toast of the app's own (not on the server).
fn note(title: &str, body: &str, url: &str) -> Notification {
    Notification {
        id: String::new(),
        title: title.into(),
        body: body.into(),
        url: Some(url.into()),
        priority: "normal".into(),
        actions: vec![],
        alarm: false,
        silent: false,
        updated_at: None,
    }
}

fn toast(app: &AppHandle, s: &Arc<State>, n: &Notification) {
    let (app2, st, n2) = (app.clone(), s.clone(), n.clone());
    notify::show(app, n, move |choice| {
        tauri::async_runtime::spawn(chosen(app2.clone(), st.clone(), n2.clone(), choice));
    });
}

async fn chosen(app: AppHandle, s: Arc<State>, n: Notification, choice: Choice) {
    let (what, body) = match &choice {
        Choice::Open(to) => {
            let to = to.as_deref().or(n.url.as_deref()).unwrap_or("/");
            let to = url::Url::parse(WEB_URL).and_then(|u| u.join(to));
            if let Some(to) = to.ok().filter(|u| matches!(u.scheme(), "https" | "http")) {
                let _ = app.opener().open_url(to.as_str(), None::<&str>);
            }
            ("read".to_owned(), serde_json::json!({}))
        }
        Choice::Dismiss => ("dismiss".to_owned(), serde_json::json!({})),
        Choice::Action(id, typed) => (
            format!("actions/{id}"),
            match typed {
                Some(t) => serde_json::json!({ "text": t }),
                None => serde_json::json!({}),
            },
        ),
    };
    if n.id.is_empty() {
        return;
    }
    let done = s
        .client
        .call::<serde_json::Value>(
            reqwest::Method::POST,
            &format!("/notifications/{}/{what}", n.id),
            Some(body),
        )
        .await;
    // never silently lost: say so, with what was typed. Not sent again by itself: it may have arrived.
    if let (Err(e), Choice::Action(_, typed)) = (done, choice) {
        let why = match e {
            ApiError::Http { code, .. } if code == "reply_required" => "Type an answer first.".to_owned(),
            ApiError::Offline => "ORVYN didn’t answer, so it may not have arrived.".to_owned(),
            _ => "It didn’t go through.".to_owned(),
        };
        let body = match typed {
            Some(t) => format!("{why} You wrote: {t}"),
            None => why,
        };
        toast(
            &app,
            &s,
            &note(
                &format!("Check this: {}", n.title),
                &body,
                n.url.as_deref().unwrap_or("/"),
            ),
        );
    }
}

// ---------------------------------------------------------------- quick box, Drop, JobOS

async fn send_waiting(app: &AppHandle, s: &Arc<State>) {
    let refused = {
        let mut w = s.waiting.lock().await;
        if w.is_empty() {
            return;
        }
        w.send(&s.client, &s.hlc).await
    };
    for k in refused {
        toast(app, s, &note("This couldn’t be saved", &k.text, "/"));
    }
}

/// What is in the clipboard, or (after Windows' own snip) the picture that lands there.
async fn drop_clipboard(app: AppHandle, s: Arc<State>, snip: bool) {
    let say = |t: &str, b: &str| toast(&app, &s, &note(t, b, "/drop"));
    if !s.client.has_session() {
        return say("Connect ORVYN first", "From the tray menu.");
    }
    let found = if snip {
        let before = tauri::async_runtime::spawn_blocking(clipboard).await.ok().flatten();
        let _ = tauri_plugin_opener::open_url("ms-screenclip:", None::<&str>);
        let mut got = None;
        for _ in 0..120 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let now = tauri::async_runtime::spawn_blocking(clipboard).await.ok().flatten();
            if now != before && matches!(now, Some(Clip::Picture(_))) {
                got = now;
                break;
            }
        }
        got
    } else {
        tauri::async_runtime::spawn_blocking(clipboard).await.ok().flatten()
    };
    let name = chrono::Local::now().format("PC %Y-%m-%d %H.%M.jpg").to_string();
    match found {
        Some(Clip::Picture(jpeg)) => match capture::drop_picture(&s.client, &s.hlc, jpeg, &name).await {
            Ok(()) => say("In Drop", &name),
            Err(_) => say("The picture couldn’t be dropped", "It is still in your clipboard."),
        },
        Some(Clip::Text(t)) => {
            let k = Kept::new(Kind::Drop, &t, chrono::Utc::now().timestamp_millis());
            match k.save(&s.client, &s.hlc).await {
                Ok(_) => say("In Drop", &k.text),
                Err(ApiError::Offline) if s.waiting.lock().await.add(k.clone()) => {
                    say("Kept here; dropped when you’re back online", &k.text)
                }
                Err(_) => say("That couldn’t be dropped", "It is still in your clipboard."),
            }
        }
        None if snip => {}
        None => say("Nothing to drop", "Copy some text, a link or a picture first."),
    }
}

#[derive(PartialEq)]
#[cfg_attr(not(windows), allow(dead_code))]
enum Clip {
    Text(String),
    Picture(Vec<u8>),
}

#[cfg(windows)]
fn clipboard() -> Option<Clip> {
    let mut c = arboard::Clipboard::new().ok()?;
    if let Ok(i) = c.get_image() {
        let (w, h) = (u32::try_from(i.width).ok()?, u32::try_from(i.height).ok()?);
        let rgb: Vec<u8> = i
            .bytes
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        let mut out = vec![];
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 88)
            .encode(&rgb, w, h, image::ExtendedColorType::Rgb8)
            .ok()?;
        return Some(Clip::Picture(out));
    }
    c.get_text()
        .ok()
        .filter(|t| !t.trim().is_empty())
        .map(|t| Clip::Text(t.trim().to_owned()))
}

#[cfg(not(windows))]
fn clipboard() -> Option<Clip> {
    None
}

fn jobos_menu(app: &AppHandle, s: &Arc<State>, id: &str) {
    let (app, s, id) = (app.clone(), s.clone(), id.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        let say = |t: &str, b: &str| toast(&app, &s, &note(t, b, "/"));
        let mut prefs = Prefs::load(&s.prefs_path);
        match id.as_str() {
            "jobos-open" => {
                let _ = tauri_plugin_opener::open_url(jobos::WEB, None::<&str>);
            }
            "jobos-folder" =>
            {
                #[cfg(windows)]
                if let Some(d) = rfd::FileDialog::new().set_title("Where is JobOS?").pick_folder() {
                    if jobos::is_jobos(&d) {
                        prefs.jobos = Some(d);
                        let _ = prefs.save(&s.prefs_path);
                        say("JobOS is set", "Start it from the tray.");
                    } else {
                        say(
                            "That folder isn’t JobOS",
                            "Choose the folder that has its pyproject.toml.",
                        );
                    }
                }
            }
            "jobos-start" => match &prefs.jobos {
                None => say("Choose JobOS’s folder first", "Tray → JobOS → Choose its folder."),
                Some(d) => {
                    say("Starting JobOS", "It takes about 10 seconds.");
                    match s.jobos.lock().unwrap().start(d) {
                        Ok(()) => say("JobOS is started", "Tray → JobOS → Open."),
                        Err(e) => say("JobOS didn’t start", &e),
                    }
                }
            },
            "jobos-stop" => match s.jobos.lock().unwrap().stop() {
                Ok(()) => say("JobOS is stopped", ""),
                Err(e) => say("JobOS is still running", &e),
            },
            _ => {}
        }
        let _ = s.items.jobos.set_text(jobos::Status::now().words());
        let _ = &mut prefs;
    });
}

// ---------------------------------------------------------------- this PC from my phone (ADR-0019)

fn show_pc(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("pc") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    // made when asked for and gone when closed: a hidden page would only use memory
    let _ = WebviewWindowBuilder::new(app, "pc", WebviewUrl::App("pc.html".into()))
        .title("This PC from my phone")
        .inner_size(560.0, 720.0)
        .center()
        .content_protected(true) // the code must not end up in a recording or a shared screen
        .build();
}

fn pc_event(app: &AppHandle, s: &Arc<State>, e: PcEvent) {
    let say = |title: String, body: &str| toast(app, s, &note(&title, body, "/pc"));
    match e {
        PcEvent::Opened(who) => say(
            format!("{who} opened a terminal session on this PC"),
            "Not you? End it from the ORVYN tray icon.",
        ),
        PcEvent::WrongPin(who) => say(format!("{who} gave a wrong terminal PIN"), "Five in a row lock it."),
        PcEvent::Locked(who) => say(
            format!("Terminal locked: {who} gave five wrong PINs"),
            "Unlock it here, from the ORVYN tray icon.",
        ),
        PcEvent::Watching(who, on) => {
            if on {
                say(
                    format!("{who} is looking at this screen"),
                    "And can use the mouse and keyboard. End it from the tray.",
                );
            }
        }
        PcEvent::Received(name) => say(format!("{name} arrived from your phone"), "It is in Downloads."),
        PcEvent::Done(_) => {
            tauri::async_runtime::spawn(pc_done(s.clone(), "terminal".into()));
        }
        PcEvent::Sessions(n) => {
            let _ = s.items.end.set_enabled(n > 0);
            let _ = s.items.end.set_text(match n {
                0 => "No terminal session open".to_owned(),
                1 => "● A terminal session is open — end it".to_owned(),
                n => format!("● {n} terminal sessions are open — end them"),
            });
            if let Some(t) = app.tray_by_id("orvyn") {
                let _ = t.set_tooltip(Some(if n > 0 { "ORVYN ● terminal open" } else { "ORVYN" }));
            }
        }
    }
    let _ = app.emit_to("pc", "pc:changed", ());
}

#[derive(serde::Serialize)]
struct PcState {
    connected: bool,
    admin: bool,
    on: bool,
    pin: bool,
    locked: bool,
    sessions: usize,
    pairs: Vec<crate::pc::pairs::Pair>,
    log: Vec<String>,
}

/// Only this app's own window may change any of this.
fn from_pc_window(w: &tauri::WebviewWindow) -> Result<Arc<State>, String> {
    if w.label() != "pc" {
        return Err("Not from here".into());
    }
    Ok(state(w.app_handle()))
}

#[tauri::command]
fn pc_state(w: tauri::WebviewWindow) -> Result<PcState, String> {
    let s = from_pc_window(&w)?;
    let (on, pin, locked, pairs) = s.remote.pairs(|p| (p.on(), p.has_pin(), p.locked(), p.list()));
    Ok(PcState {
        connected: s.client.has_session(),
        admin: is_admin(),
        on,
        pin,
        locked,
        sessions: s.remote.sessions(),
        pairs,
        log: s.remote.last_log(30),
    })
}

#[tauri::command]
fn pc_set_on(w: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    let s = from_pc_window(&w)?;
    if on && is_admin() {
        return Err("ORVYN is running as administrator. Start it normally first.".into());
    }
    if on && !s.client.has_session() {
        return Err("Connect ORVYN first (tray menu)".into());
    }
    s.remote.set_on(on)
}

#[tauri::command(async)]
fn pc_set_pin(w: tauri::WebviewWindow, pin: String) -> Result<(), String> {
    from_pc_window(&w)?.remote.set_pin(&pin)
}

#[derive(serde::Serialize)]
struct PcCode {
    text: String,
    svg: String,
}

#[tauri::command]
fn pc_pair(w: tauri::WebviewWindow) -> Result<PcCode, String> {
    let text = from_pc_window(&w)?.remote.new_code()?;
    // after the #, which a browser never sends to any server
    let qr = qrcode::QrCode::new(format!("{WEB_URL}/pc#{text}")).map_err(|_| "Couldn’t draw the code".to_owned())?;
    let svg = qr
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .build();
    Ok(PcCode { text, svg })
}

#[tauri::command]
fn pc_remove(w: tauri::WebviewWindow, id: String) -> Result<(), String> {
    from_pc_window(&w)?.remote.remove(&id)
}

#[tauri::command]
fn pc_unlock(w: tauri::WebviewWindow) -> Result<(), String> {
    from_pc_window(&w)?.remote.pairs(|p| p.unlock())
}

#[tauri::command]
fn pc_end(w: tauri::WebviewWindow) -> Result<(), String> {
    from_pc_window(&w)?.remote.end_all("ended");
    Ok(())
}

// ---------------------------------------------------------------- Pilot (spec 0039, ADR-0036)

const PILOT_SHORTCUT: &str = "Ctrl+Alt+P";
/// the box I write in, and the small one that shows how it goes
const PILOT_ASK: (f64, f64) = (600.0, 250.0);
const PILOT_WORK: (f64, f64) = (380.0, 250.0);

/// My devices hear that something ended or waits for me: which kind of thing, never what it was.
async fn pc_done(s: Arc<State>, what: serde_json::Value) {
    let body = serde_json::json!({ "id": uuid::Uuid::now_v7(), "pc": s.remote.pc_name, "what": what });
    for wait in [0, 5, 30, 120] {
        tokio::time::sleep(Duration::from_secs(wait)).await;
        let sent = s
            .client
            .call::<serde_json::Value>(reqwest::Method::POST, "/pc/done", Some(body.clone()))
            .await;
        if !matches!(sent, Err(ApiError::Offline)) {
            break; // the id makes a repeat count once
        }
    }
}

/// Job links from a wish go to Apply's queue (spec 0036); my Chrome does the rest.
async fn to_apply(client: &Client, links: &str) -> Result<String, String> {
    #[derive(serde::Deserialize)]
    struct Reply {
        added: u32,
        already: u32,
    }
    let body = serde_json::json!({ "text": links, "signIn": true });
    let r: Result<Reply, ApiError> = client.call(reqwest::Method::POST, "/apply/batches", Some(body)).await;
    match r {
        Ok(r) if r.added + r.already == 0 => Err("No job link in that".into()),
        Ok(r) => {
            let old = if r.already > 0 {
                format!(" {} were there already.", r.already)
            } else {
                String::new()
            };
            Ok(format!(
                "{} handed to Apply.{old} It works through them in Chrome, with the ORVYN panel open.",
                r.added
            ))
        }
        Err(ApiError::SignedOut) => Err("Connect this PC to ORVYN first".into()),
        Err(ApiError::Offline) => Err("ORVYN can’t be reached now".into()),
        Err(ApiError::Http { status: 403, .. }) => Err("Apply is not on for your account".into()),
        Err(e) => Err(format!("Apply didn’t take them ({e})")),
    }
}

#[cfg(windows)]
fn pilot_here(dir: &std::path::Path, changed: mpsc::UnboundedSender<()>, remote: &Arc<Remote>) -> Option<PilotHere> {
    let minds = Arc::new(crate::pilot::minds::Real::new(Box::new(KeyringKeys("pilot"))));
    let world = Arc::new(crate::pilot::win::Windows::default());
    world.warm();
    let log = remote.clone();
    let it = Pilot::new(
        world,
        minds.clone(),
        crate::pilot::purse::Purse::load(dir.join("pilot.json")),
        crate::pilot::skills::Skills::load(dir.join("pilot-skills.bin")),
        crate::pilot::later::List::load(dir.join("pilot-later.bin")),
        Box::new(move || {
            let _ = changed.send(());
        }),
        Box::new(move |l| log.note(l)),
    );
    remote.set_agent(Arc::new(it.clone()));
    Some(PilotHere { it, minds })
}
#[cfg(not(windows))]
fn pilot_here(_: &std::path::Path, _: mpsc::UnboundedSender<()>, _: &Arc<Remote>) -> Option<PilotHere> {
    None
}

/// From a key or the tray. Windows hangs when a window is made inside such a handler, so it is made outside.
fn ask_pilot(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || show_pilot(&app, true));
}

/// To write a wish (`ask`), or beside my work while Pilot works: then it never takes the keyboard from the window in use.
fn show_pilot(app: &AppHandle, ask: bool) {
    let busy = state(app).pilot.as_ref().is_some_and(|p| p.it.view().status.busy());
    let ask = ask && !busy;
    let w = match app.get_webview_window("pilot") {
        Some(w) => w,
        None => {
            let made = WebviewWindowBuilder::new(app, "pilot", WebviewUrl::App("pilot.html".into()))
                .title("Pilot")
                .inner_size(PILOT_ASK.0, PILOT_ASK.1)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .content_protected(true) // not in Pilot's own pictures, nor a shared screen: keys are typed here
                .build();
            match made {
                Ok(w) => w,
                Err(e) => return eprintln!("the Pilot window could not be made: {e}"),
            }
        }
    };
    let (width, height) = if ask { PILOT_ASK } else { PILOT_WORK };
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    let _ = w.set_focusable(ask);
    if ask {
        let _ = w.center();
    } else if let Ok(Some(m)) = w.primary_monitor() {
        let (area, f) = (m.work_area(), m.scale_factor());
        let at = |from: i32, size: u32, mine: f64| from + size as i32 - ((mine + 16.0) * f) as i32;
        let _ = w.set_position(tauri::PhysicalPosition::new(
            at(area.position.x, area.size.width, width),
            at(area.position.y, area.size.height, height),
        ));
    }
    let _ = w.show();
    if ask {
        let _ = w.set_focus();
    }
    let _ = w.emit("pilot:open", ask);
}

fn pilot_event(app: &AppHandle, s: &State) {
    let Some(p) = &s.pilot else { return };
    let v = p.it.view();
    s.remote.tell_pilot();
    let w = app.get_webview_window("pilot");
    // begun from the phone: whoever sits here sees it
    if v.status.busy() && !w.as_ref().is_some_and(|w| w.is_visible().unwrap_or(false)) {
        show_pilot(app, false);
    }
    if let Some(w) = w {
        // words are typed into it only when it asks for some
        let _ = w.set_focusable(v.status == Status::Asking || !v.status.busy());
    }
    let _ = app.emit_to("pilot", "pilot:changed", &v);
}

/// Only Pilot's own window may do any of this.
fn from_pilot(w: &tauri::WebviewWindow) -> Result<Arc<State>, String> {
    let s = state(w.app_handle());
    if w.label() != "pilot" || s.pilot.is_none() {
        return Err("Not from here".into());
    }
    Ok(s)
}

#[tauri::command]
fn pilot_view(w: tauri::WebviewWindow) -> Result<View, String> {
    Ok(from_pilot(&w)?.pilot.as_ref().unwrap().it.view())
}

#[tauri::command]
fn pilot_start(w: tauri::WebviewWindow, wish: String) -> Result<(), String> {
    let s = from_pilot(&w)?;
    if is_admin() {
        return Err("ORVYN is running as administrator. Start it normally first.".into());
    }
    s.pilot.as_ref().unwrap().it.start(&wish, crate::pilot::HERE)?;
    show_pilot(w.app_handle(), false);
    Ok(())
}

#[tauri::command]
fn pilot_do(w: tauri::WebviewWindow, what: String) -> Result<(), String> {
    let s = from_pilot(&w)?;
    let p = &s.pilot.as_ref().unwrap().it;
    match what.as_str() {
        "stop" => p.stop(),
        "continue" => p.go_on(),
        // Windows' own dictation, into the box
        "speak" => {
            let _ = w.set_focus();
            hands().input(&crate::pc::deck::Input::Key { key: "win+h".into() })?;
        }
        "again" => show_pilot(w.app_handle(), true),
        "wrong" => return p.wrong(crate::pilot::HERE),
        "hide" => {
            let _ = w.hide();
        }
        _ => return Err("Not from here".into()),
    }
    Ok(())
}

#[tauri::command]
fn pilot_answer(
    w: tauri::WebviewWindow,
    yes: Option<bool>,
    text: Option<String>,
    n: Option<usize>,
) -> Result<(), String> {
    let s = from_pilot(&w)?;
    let a = match (yes, text) {
        (Some(true), _) => Answer::Yes,
        (Some(false), _) => Answer::No,
        (None, Some(t)) if !t.trim().is_empty() => Answer::Text(t),
        _ => return Err("Write an answer first".into()),
    };
    if s.pilot.as_ref().unwrap().it.answer(a, n) {
        Ok(())
    } else {
        Err("That question is not open any more".into())
    }
}

/// Into the Windows Credential Manager; it is never shown again. Empty removes it.
#[tauri::command(async)]
fn pilot_key(w: tauri::WebviewWindow, provider: Provider, key: String) -> Result<View, String> {
    let s = from_pilot(&w)?;
    let p = s.pilot.as_ref().unwrap();
    p.minds.set_key(provider, Some(&key))?;
    p.it.told();
    Ok(p.it.view())
}

/// What it does from memory; `forget` one of them, or `all`.
#[tauri::command]
fn pilot_learned(w: tauri::WebviewWindow, forget: Option<String>, all: Option<bool>) -> Result<Vec<String>, String> {
    let s = from_pilot(&w)?;
    let p = &s.pilot.as_ref().unwrap().it;
    if all == Some(true) {
        p.forget(None);
    } else if let Some(one) = forget {
        p.forget(Some(&one));
    }
    Ok(p.learned())
}

/// Something is no longer to be done later.
#[tauri::command]
fn pilot_drop(w: tauri::WebviewWindow, id: String) -> Result<(), String> {
    from_pilot(&w)?.pilot.as_ref().unwrap().it.drop_later(&id)
}

#[tauri::command]
fn pilot_cap(w: tauri::WebviewWindow, usd: f64) -> Result<(), String> {
    from_pilot(&w)?.pilot.as_ref().unwrap().it.set_cap(usd)
}

fn hands() -> Box<dyn crate::pc::deck::Hands> {
    #[cfg(windows)]
    return Box::new(crate::pc::deck::Windows);
    #[cfg(not(windows))]
    Box::new(crate::pc::deck::Nothing)
}

/// Commands run as me, never as administrator (spec 0021).
fn is_admin() -> bool {
    #[cfg(windows)]
    return unsafe { windows::Win32::UI::Shell::IsUserAnAdmin().as_bool() };
    #[cfg(not(windows))]
    false
}

// ---------------------------------------------------------------- My Day

fn start_tracking(s: &State) {
    if s.client.has_session() {
        let mut w = s.watcher.lock().unwrap();
        if w.is_none() {
            *w = Some(Watcher::start(s.samples.clone()));
        }
    }
}

fn stop_tracking(s: &State) {
    let _ended = s.watcher.lock().unwrap().take();
}

/// Samples become spans; spans are sent every minute.
async fn record(s: Arc<State>, mut looks: mpsc::Receiver<Sample>) {
    let mut sent = std::time::Instant::now();
    while let Some(look) = looks.recv().await {
        if s.watcher.lock().unwrap().is_none() {
            continue; // the last look of a watcher that was just stopped
        }
        let closed = s.tracker.lock().unwrap().step(&look);
        if let Some(span) = closed {
            s.queue.lock().await.add(span);
        }
        if sent.elapsed() >= Duration::from_secs(60) {
            sent = std::time::Instant::now();
            let open = s.tracker.lock().unwrap().open.clone();
            let mut q = s.queue.lock().await;
            if let Err(ApiError::Http { status: 403, .. }) = q.send(&s.client, open.as_ref()).await {
                stop_tracking(&s);
                let _ = s.items.track.set_text("Track my day (My Day isn’t on for you)");
            }
        }
    }
}

/// Ends the span in progress and sends everything.
async fn flush(s: &State) -> Result<(), ApiError> {
    let last = s.tracker.lock().unwrap().stop();
    let mut q = s.queue.lock().await;
    if let Some(span) = last {
        q.add(span);
    }
    q.send(&s.client, None).await
}

/// Signed out: nothing of this person stays for the next one.
async fn leave(s: &State) {
    stop_tracking(s);
    if let Some(p) = &s.pilot {
        p.it.leave();
    }
    s.remote.leave();
    s.waiting.lock().await.clear();
    s.tracker.lock().unwrap().open = None;
    s.queue.lock().await.clear();
    s.shown.lock().unwrap().clear();
}

async fn stop_live(s: &State) {
    if let Some(t) = s.live_task.lock().await.take() {
        t.abort();
    }
    s.live.store(false, Ordering::Relaxed);
}

fn refresh_menu(s: &State) {
    let connected = s.client.has_session();
    let me = s.client.me.try_read().ok().and_then(|m| m.clone());
    let status = match (connected, s.live.load(Ordering::Relaxed)) {
        (false, _) => "Not connected".to_owned(),
        (true, true) => format!("● Live — {}", me.map(|m| m.email).unwrap_or_default()),
        (true, false) => "○ Reconnecting…".to_owned(),
    };
    let _ = s.items.status.set_text(status);
    let _ = s
        .items
        .connect
        .set_text(if connected { "Disconnect" } else { "Connect to ORVYN…" });
    let _ = s.items.test.set_enabled(connected);
}
