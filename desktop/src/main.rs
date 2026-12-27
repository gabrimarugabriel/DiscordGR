// NiteGR — janela nativa do Windows.
// Usa o WebView2 que já vem no Windows, então o app é um único .exe pequeno.
// A interface vem do servidor. Se a pasta "servidor" estiver ao lado do .exe,
// o próprio app liga o servidor local (precisa do Node.js 22.13 ou mais novo).
// Minimizado por um minuto, sem chamada nem nada em andamento, ele fecha o WebView2 inteiro e fica só
// a janela vazia perguntando ao servidor se chegou algo (veja sono.rs e public/js/economia.js).
#![windows_subsystem = "windows"]

mod sono;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    fs,
    io::Read,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, Arc, Mutex},
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows},
    window::{Icon, Theme, UserAttentionType, Window, WindowBuilder},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS},
    System::{Registry::*, Threading::{CreateMutexW, GetCurrentProcess, TerminateProcess}},
    UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
};
use wry::{
    http::Response, MemoryUsageLevel, NewWindowResponse, PermissionKind, PermissionResponse,
    WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows,
};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const ONLINE_URL: &str = env!("NITEGR_URL");
const CONNECT_HTML: &str = include_str!("../../shell/connect.html");
const CONNECT_ORIGIN: &str = "http://nitegr.localhost";
const CLASS: &str = "NiteGRJanela";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Uma atualização está sendo baixada: não é hora de fechar a página.
static BUSY: AtomicBool = AtomicBool::new(false);

enum Msg {
    Load(String),
    Eval(String),
    Restart,
    /// a página diz se aceita dormir e como a pessoa quer ser avisada (null = não aceita)
    Allow(Value),
    /// o servidor respondeu à conferência: (tentativa, hora do servidor)
    Checked(u64, i64),
    /// a página guardou tudo e pode ser fechada
    Sleep(u64),
    /// chegou algo durante o sono: (sono, mensagens que merecem aviso, alguém está ligando)
    News(u64, i64, bool),
    Wake,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn arg(name: &str) -> Option<String> {
    let prefix = format!("--{name}=");
    std::env::args().find_map(|a| a.strip_prefix(&prefix).map(String::from))
}

/// Deixa só "esquema://host:porta"; qualquer coisa fora de http(s) é recusada.
fn origin(url: &str) -> Option<String> {
    let url = url.trim();
    let url = if url.contains("://") { url.to_string() } else { format!("http://{url}") };
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = rest.split(['/', '?', '#', '\\']).next()?.to_ascii_lowercase();
    let valid = !host.is_empty()
        && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c));
    if !valid {
        return None;
    }
    let default_port = if scheme == "http" { ":80" } else { ":443" };
    Some(format!("{scheme}://{}", host.strip_suffix(default_port).unwrap_or(&host)))
}

fn is_local(origin: &str) -> bool {
    let host = origin.split("://").nth(1).unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    host == "localhost" || host == "127.0.0.1"
}

fn open_external(url: &str) {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let (op, target) = (wide("open"), wide(url));
        unsafe {
            ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
        }
    }
}

/// Mesmo cálculo do app antigo: banimentos por aparelho continuam valendo.
fn device_id() -> String {
    let (key, name) = (wide("SOFTWARE\\Microsoft\\Cryptography"), wide("MachineGuid"));
    let mut buf = [0u16; 128];
    let mut size = (buf.len() * 2) as u32;
    let ok = unsafe {
        RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size)
    } == 0;
    let raw = if ok {
        String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)])
    } else {
        std::env::var("COMPUTERNAME").unwrap_or_default()
    };
    let hash: String = Sha256::digest(format!("discordgr|{raw}")).iter().map(|b| format!("{b:02x}")).collect();
    format!("pc-{}", &hash[..40])
}

// ---------- configuração ----------
#[derive(Clone)]
struct Config {
    file: PathBuf,
    data: Value,
}

impl Config {
    fn load(dir: &Path) -> Self {
        let file = dir.join("config.json");
        let data = fs::read_to_string(&file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        Config { file, data }
    }
    fn text(&self, key: &str) -> String {
        self.data[key].as_str().unwrap_or("").to_string()
    }
    fn set(&mut self, key: &str, value: String) {
        self.data[key] = Value::String(value);
    }
    fn save(&self) {
        if let Some(dir) = self.file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let tmp = self.file.with_extension("tmp");
        if fs::write(&tmp, self.data.to_string()).is_ok() {
            let _ = fs::rename(&tmp, &self.file);
        }
    }
}

/// Quem já usava o app antigo nesse mesmo endereço continua conectado.
fn import_old_session(config: &mut Config, server: &str) {
    if config.data.get("sessions").is_some_and(|s| s.get(server).is_some()) {
        return;
    }
    let Some(roaming) = std::env::var_os("APPDATA") else { return };
    let old = Config::load(&PathBuf::from(roaming).join("DiscordGR"));
    if origin(&old.text("serverUrl")).as_deref() == Some(server) {
        config.data["sessions"][server] = json!({ "token": old.text("sessionToken"), "lastId": old.text("lastId") });
    }
}

// ---------- servidor ----------
fn agent(timeout: u64) -> Option<ureq::Agent> {
    let tls = native_tls::TlsConnector::new().ok()?;
    Some(ureq::AgentBuilder::new().tls_connector(Arc::new(tls)).timeout(Duration::from_secs(timeout)).redirects(0).build())
}

/// "localhost" tenta IPv6 antes e pode perder 2 s por tentativa no Windows
fn direct(server: &str) -> String {
    server.replacen("://localhost", "://127.0.0.1", 1)
}

fn health(server: &str, timeout: u64) -> Option<Value> {
    let (agent, server) = (agent(timeout)?, direct(server));
    let text = agent.get(&format!("{server}/api/health")).call().ok()?.into_string().ok()?;
    serde_json::from_str(&text).ok()
}

fn is_up(server: &str) -> bool {
    health(server, 8).is_some_and(|v| v["ok"] == true)
}

// ---------- atualização ----------
fn version_number(v: &str) -> Vec<u32> {
    let mut n: Vec<u32> = v.split('.').map(|p| p.parse().unwrap_or(0)).collect();
    n.resize(3, 0);
    n
}

fn old_exe(exe: &Path) -> PathBuf {
    exe.with_file_name("NiteGR.antigo.exe")
}

/// Baixa o NiteGR.exe novo e troca este arquivo. Só do endereço oficial gravado no programa: outro
/// servidor que a pessoa tenha escolhido nunca consegue mandar um programa para este computador.
fn update_self(progress: impl Fn(u64)) -> Result<(), String> {
    let site = origin(ONLINE_URL).ok_or("endereço inválido")?;
    if !site.starts_with("https://") && !is_local(&site) {
        return Err("endereço sem https".into());
    }
    let tls = native_tls::TlsConnector::new().map_err(|e| e.to_string())?;
    let agent = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(tls))
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .redirects(0)
        .build();
    let text = agent.get(&format!("{site}/api/version")).call().map_err(|e| e.to_string())?.into_string().map_err(|e| e.to_string())?;
    let info: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let new = &info["apps"]["pc"];
    let version = new["versao"].as_str().unwrap_or("");
    if version_number(version) <= version_number(VERSION) {
        return Err("este já é o mais novo".into());
    }
    let hash = new["hash"].as_str().filter(|h| h.len() == 64).ok_or("sem código de conferência")?.to_ascii_lowercase();
    let res = agent.get(&format!("{site}/download")).call().map_err(|e| e.to_string())?;
    let total = res.header("content-length").and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let mut data = Vec::new();
    let mut reader = res.into_reader().take(200 * 1024 * 1024);
    let mut chunk = vec![0u8; 65536];
    let mut shown = 0;
    loop {
        let n = reader.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        data.extend_from_slice(&chunk[..n]);
        let percent = if total > 0 { data.len() as u64 * 100 / total } else { 0 };
        if percent > shown {
            shown = percent;
            progress(percent);
        }
    }
    let got: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
    if got != hash || !data.starts_with(b"MZ") {
        return Err("o arquivo não conferiu".into());
    }
    // o Windows não deixa apagar um programa aberto, mas deixa mudar o nome dele
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let (fresh, old) = (exe.with_file_name("NiteGR.novo.exe"), old_exe(&exe));
    fs::write(&fresh, &data).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&old);
    if let Err(e) = fs::rename(&exe, &old) {
        let _ = fs::remove_file(&fresh);
        return Err(e.to_string());
    }
    if let Err(e) = fs::rename(&fresh, &exe) {
        let _ = fs::rename(&old, &exe);
        return Err(e.to_string());
    }
    Ok(())
}

fn local_server_file() -> Option<PathBuf> {
    let file = std::env::current_exe().ok()?.parent()?.join("servidor").join("nitegr.js");
    file.exists().then_some(file)
}

struct Local {
    url: String,
    child: Option<Child>,
    error: Option<String>,
}

/// Liga o servidor que está ao lado do .exe, ou reaproveita um NiteGR já ligado.
fn start_local(file: &Path, log: &Path) -> Local {
    let mut port = 3000;
    for candidate in 3000..3010 {
        port = candidate;
        let url = format!("http://localhost:{port}");
        let free = |ip: &str| std::net::TcpListener::bind((ip, port)).map_or_else(|e| e.kind() == std::io::ErrorKind::AddrNotAvailable, |_| true);
        if free("0.0.0.0") && free("::1") {
            break;
        }
        if health(&url, 2).is_some_and(|v| v["name"] == "NiteGR") {
            return Local { url, child: None, error: None };
        }
    }
    let url = format!("http://localhost:{port}");
    let _ = fs::create_dir_all(log.parent().unwrap_or(Path::new(".")));
    let mut cmd = Command::new("node");
    cmd.arg(file)
        .env("PORT", port.to_string())
        .current_dir(file.parent().unwrap_or(Path::new(".")))
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    if let Ok(out) = fs::File::create(log) {
        if let Ok(err) = out.try_clone() {
            cmd.stderr(err);
        }
        cmd.stdout(out);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => {
            return Local { url, child: None, error: Some("O Node.js não foi encontrado neste computador. Instale em nodejs.org e abra o NiteGR de novo.".into()) }
        }
    };
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(25) {
        if health(&url, 2).is_some_and(|v| v["ok"] == true) {
            return Local { url, child: Some(child), error: None };
        }
        if let Ok(Some(_)) = child.try_wait() {
            return Local { url, child: None, error: Some(format!("O servidor local fechou sozinho. Detalhes em {}", log.display())) };
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    Local { url, child: Some(child), error: Some("O servidor local está demorando para responder.".into()) }
}

/// Conversa com o Ollama deste computador. Sem conversa, devolve os modelos instalados e, se ele estiver
/// fechado, abre. O endereço é fixo: a página não escolhe para onde vai o pedido.
fn ollama(chat: &Value) -> Result<Value, String> {
    const BASE: &str = "http://127.0.0.1:11434";
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(3)).timeout_read(Duration::from_secs(58)).redirects(0).build();
    let read = |r: Result<ureq::Response, ureq::Error>| -> Result<Value, String> {
        let text = r.map_err(|e| e.to_string())?.into_string().map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    };
    if chat.is_object() {
        return read(agent.post(&format!("{BASE}/api/chat")).send_string(&chat.to_string()));
    }
    let tags = || read(agent.get(&format!("{BASE}/api/tags")).call());
    if let Ok(v) = tags() {
        return Ok(v);
    }
    let exe = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default()).join("Programs").join("Ollama").join("ollama.exe");
    if !exe.is_file() {
        return Err("sem o Ollama".into());
    }
    Command::new(exe)
        .arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;
    for _ in 0..20 {
        std::thread::sleep(Duration::from_millis(500));
        if let Ok(v) = tags() {
            return Ok(v);
        }
    }
    Err("o Ollama não abriu".into())
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn connect_page(server: &str, error: Option<&str>) -> String {
    let mut url = format!("{CONNECT_ORIGIN}/?url={}", encode(server));
    if let Some(e) = error {
        url += &format!("&erro={}", encode(e));
    }
    url
}

fn bridge_script(server: &str, config: &Config, woke: bool) -> String {
    let info = json!({
        "shellVersion": VERSION,
        "deviceId": device_id(),
        "serverUrl": server,
        "platform": "webview2",
        "captureAudio": "excludeSelf",
        "acordou": woke,
        "savedSession": {
            "token": config.data["sessions"][server]["token"].as_str().unwrap_or(""),
            "lastId": config.data["sessions"][server]["lastId"].as_str().unwrap_or("")
        }
    });
    // Só a página do servidor e a tela de conexão recebem a ponte (nunca um iframe de fora).
    format!(
        r#"(() => {{
  if (window.top !== window || ![{server}, {connect}].includes(location.origin)) return;
  const send = (cmd, data) => window.ipc.postMessage(JSON.stringify({{ cmd, data }}));
  let waiting = [], ollamaId = 0;
  const ollamaWait = {{}};
  window.__niteOllama = (id, v) => {{ const f = ollamaWait[id]; delete ollamaWait[id]; if (f) f(v); }};
  window.__niteRetry = (ok) => {{ const w = waiting; waiting = []; w.forEach(f => f(ok)); }};
  window.niteShell = Object.freeze({{
    ...{info},
    saveSession: (d) => send('session', d || {{}}),
    update: () => send('update'),
    podeDormir: (d) => send('pode', d === true ? {{}} : d || null),
    dormir: (vez) => send('dormir', vez),
    ollama: (chat) => new Promise(r => {{ const id = ++ollamaId; ollamaWait[id] = r; send('ollama', {{ id, chat }}); }}),
    setServerUrl: (u) => send('server', String(u || '')),
    retryConnect: () => new Promise(r => {{ waiting.push(r); send('retry'); }})
  }});
}})();"#,
        server = json!(server),
        connect = json!(CONNECT_ORIGIN),
        info = info
    )
}

fn handle_ipc(body: &str, server: &str, config: &Arc<Mutex<Config>>, proxy: &EventLoopProxy<Msg>) {
    let Ok(msg) = serde_json::from_str::<Value>(body) else { return };
    match msg["cmd"].as_str() {
        Some("session") => {
            let mut c = config.lock().unwrap();
            if let Some(t) = msg["data"]["token"].as_str() {
                c.data["sessions"][server]["token"] = json!(t.chars().take(200).collect::<String>());
            }
            if let Some(id) = msg["data"]["lastId"].as_str() {
                c.data["sessions"][server]["lastId"] = json!(id.chars().filter(char::is_ascii_digit).take(12).collect::<String>());
            }
            c.save();
        }
        Some("server") => {
            let mut c = config.lock().unwrap();
            let text = msg["data"].as_str().unwrap_or("").trim().to_string();
            // vazio = voltar ao padrão
            c.set("serverUrl", if text.is_empty() { String::new() } else { origin(&text).unwrap_or_default() });
            c.save();
            let _ = proxy.send_event(Msg::Restart);
        }
        Some("update") => {
            if BUSY.swap(true, SeqCst) {
                return;
            }
            let proxy = proxy.clone();
            std::thread::spawn(move || {
                let tell = |v: Value| {
                    let _ = proxy.send_event(Msg::Eval(format!("window.niteAtualizando && window.niteAtualizando({v})")));
                };
                match update_self(|percent| tell(json!({ "feito": percent }))) {
                    Ok(()) => {
                        tell(json!({ "pronto": true }));
                        std::thread::sleep(Duration::from_millis(700));
                        let _ = proxy.send_event(Msg::Restart);
                    }
                    Err(e) => {
                        tell(json!({ "erro": e }));
                        BUSY.store(false, SeqCst);
                    }
                }
            });
        }
        Some("pode") => {
            let _ = proxy.send_event(Msg::Allow(msg["data"].clone()));
        }
        Some("dormir") => {
            let _ = proxy.send_event(Msg::Sleep(msg["data"].as_u64().unwrap_or(0)));
        }
        // o Ollama deste computador: a página pede a lista de modelos (chat vazio) ou uma resposta
        Some("ollama") => {
            if origin(ONLINE_URL).as_deref() != Some(server) && !is_local(server) {
                return;
            }
            let (id, chat, proxy) = (msg["data"]["id"].as_u64().unwrap_or(0), msg["data"]["chat"].clone(), proxy.clone());
            std::thread::spawn(move || {
                let v = match ollama(&chat) {
                    Ok(dados) => json!({ "ok": true, "dados": dados }),
                    Err(e) => json!({ "ok": false, "erro": e }),
                };
                let _ = proxy.send_event(Msg::Eval(format!("window.__niteOllama && window.__niteOllama({id}, {v})")));
            });
        }
        Some("retry") => {
            let (server, proxy) = (server.to_string(), proxy.clone());
            std::thread::spawn(move || {
                let ok = is_up(&server);
                let _ = proxy.send_event(Msg::Eval(format!("window.__niteRetry && window.__niteRetry({ok})")));
                if ok {
                    let _ = proxy.send_event(Msg::Load(format!("{server}/")));
                }
            });
        }
        _ => {}
    }
}

fn already_running(id: &str) -> bool {
    let name = wide(&format!("Local\\NiteGR-{id}"));
    unsafe {
        // o mutex fica aberto de propósito até o programa fechar
        CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if GetLastError() != ERROR_ALREADY_EXISTS {
            return false;
        }
        let window = FindWindowW(wide(CLASS).as_ptr(), std::ptr::null());
        if !window.is_null() {
            if IsIconic(window) != 0 {
                ShowWindow(window, SW_RESTORE);
            }
            SetForegroundWindow(window);
        }
        true
    }
}

fn main() {
    // --dados=PASTA isola configuração e cache (usado nos testes)
    let custom = arg("dados").map(PathBuf::from);
    let base = |var: &str| PathBuf::from(std::env::var_os(var).unwrap_or_default()).join("NiteGR");
    let config_dir = custom.clone().unwrap_or_else(|| base("APPDATA"));
    let cache_dir = custom.clone().unwrap_or_else(|| base("LOCALAPPDATA"));
    // depois de trocar o servidor, a janela nova espera a antiga fechar
    if arg("reinicio").is_some() {
        std::thread::sleep(Duration::from_millis(900));
    }
    if already_running(if custom.is_some() { "teste" } else { "app" }) {
        return;
    }

    // sobra da última atualização (o arquivo antigo só pode sair depois de fechar)
    if let Ok(exe) = std::env::current_exe() {
        let _ = fs::remove_file(old_exe(&exe));
    }

    let mut config = Config::load(&config_dir);
    let chosen = arg("servidor").or_else(|| Some(config.text("serverUrl")).filter(|s| !s.is_empty()));
    let mut local: Option<Local> = None;
    let server = match (chosen.and_then(|u| origin(&u)), local_server_file()) {
        (Some(url), _) => url,
        (None, Some(file)) => {
            let started = start_local(&file, &cache_dir.join("servidor.log"));
            let url = started.url.clone();
            local = Some(started);
            url
        }
        (None, None) => origin(ONLINE_URL).unwrap_or_else(|| "http://localhost:3000".into()),
    };
    if custom.is_none() {
        import_old_session(&mut config, &server);
    }
    let error = local.as_ref().and_then(|l| l.error.clone());
    let first = if error.is_none() && (local.is_some() || is_up(&server)) {
        format!("{server}/")
    } else {
        connect_page(&server, error.as_deref())
    };

    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let icon = Icon::from_resource(1, None).ok();
    let window = WindowBuilder::new()
        .with_title("NiteGR")
        .with_inner_size(LogicalSize::new(1320.0, 840.0))
        .with_min_inner_size(LogicalSize::new(420.0, 560.0))
        .with_window_classname(CLASS)
        .with_window_icon(icon.clone())
        .with_taskbar_icon(icon)
        .with_theme(Some(Theme::Dark))
        .with_background_color((9, 10, 16, 255))
        .build(&event_loop)
        .expect("janela");

    let mut args = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI --autoplay-policy=no-user-gesture-required --disable-background-networking",
    );
    // http fora do localhost não libera microfone/tela; é o servidor que a pessoa escolheu.
    if server.starts_with("http://") && !is_local(&server) {
        args += &format!(" --unsafely-treat-insecure-origin-as-secure={server}");
    }
    if let Some(port) = arg("depurar").and_then(|p| p.parse::<u16>().ok()).filter(|_| custom.is_some()) {
        args += &format!(" --remote-debugging-port={port}");
    }

    // --motor=OPÇÕES troca as opções do navegador; só nos testes de memória
    if let Some(custom_args) = arg("motor").filter(|_| custom.is_some()) {
        args += &format!(" {custom_args}");
    }
    let nap = arg("dormir").and_then(|s| s.parse().ok()).filter(|_| custom.is_some()).map_or(sono::DEPOIS, Duration::from_secs);

    let config = Arc::new(Mutex::new(config));
    let mut context = WebContext::new(Some(cache_dir.join("navegador")));
    // chamada ao abrir e a cada vez que a janela acorda
    let (page_server, page_config, page_proxy) = (server.clone(), config.clone(), proxy.clone());
    let mut open_page = move |window: &Window, first: String, woke: bool| -> wry::Result<WebView> {
        let script = bridge_script(&page_server, &page_config.lock().unwrap(), woke);
        let (ipc_server, ipc_config, ipc_proxy) = (page_server.clone(), page_config.clone(), page_proxy.clone());
        let nav_server = page_server.clone();
        WebViewBuilder::new_with_web_context(&mut context)
            .with_url(first)
            .with_background_color((9, 10, 16, 255))
            .with_initialization_script_for_main_only(script, true)
            .with_custom_protocol("nitegr".into(), |_, _| {
                Response::builder()
                    .header("Content-Type", "text/html; charset=utf-8")
                    .body(Cow::Borrowed(CONNECT_HTML.as_bytes()))
                    .unwrap()
            })
            .with_ipc_handler(move |req| {
                let from = origin(&req.uri().to_string());
                if from.as_deref() == Some(ipc_server.as_str()) || from.as_deref() == Some(CONNECT_ORIGIN) {
                    handle_ipc(req.body(), &ipc_server, &ipc_config, &ipc_proxy);
                }
            })
            .with_navigation_handler(move |url| {
                if url.starts_with("about:") || url.starts_with("nitegr:") {
                    return true;
                }
                let target = url.strip_prefix("blob:").unwrap_or(&url);
                let from = origin(target);
                if from.as_deref() == Some(nav_server.as_str()) || from.as_deref() == Some(CONNECT_ORIGIN) {
                    return true;
                }
                open_external(&url);
                false
            })
            .with_new_window_req_handler(|url, _| {
                open_external(&url);
                NewWindowResponse::Deny
            })
            .with_permission_handler(|kind| match kind {
                PermissionKind::Microphone
                | PermissionKind::Camera
                | PermissionKind::Notifications
                | PermissionKind::Autoplay
                | PermissionKind::AutomaticDownloads => PermissionResponse::Allow,
                _ => PermissionResponse::Default,
            })
            .with_additional_browser_args(args.clone())
            .build(window)
    };

    let mut webview = match open_page(&window, first, false) {
        Ok(w) => Some(w),
        Err(_) => {
            let text = wide("O NiteGR precisa do Microsoft Edge WebView2, que já vem no Windows 11.\n\nInstale o \"WebView2 Runtime\" pelo site da Microsoft e abra o NiteGR de novo.");
            unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), wide("NiteGR").as_ptr(), MB_ICONERROR) };
            stop(&mut local);
            return;
        }
    };

    let mut low = false;
    let mut allow = Value::Null; // o que a página combinou; null = não dormir
    let mut next: Option<Instant> = None; // próxima tentativa de dormir
    let mut since = 0; // hora do servidor em que a página foi fechada
    let mut pending = 0; // mensagens avisadas durante o sono
    // cada sono, e cada volta, tem um número: resposta atrasada de um sono que já acabou é ignorada
    let turn = Arc::new(AtomicU64::new(1));
    let reachable = Arc::new(AtomicBool::new(true));
    let notifier = sono::Aviso::novo(window.hwnd());
    event_loop.run(move |event, _, flow| {
        *flow = next.map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                window.set_visible(false);
                notifier.tirar();
                force_exit_later();
                stop(&mut local);
                *flow = ControlFlow::Exit;
            }
            // minimizado: pede para o WebView2 devolver memória ao Windows (chamadas continuam) e,
            // um minuto depois, tenta dormir
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                let minimized = window.is_minimized();
                if minimized != low {
                    low = minimized;
                    turn.fetch_add(1, SeqCst);
                    next = low.then(|| Instant::now() + nap);
                    *flow = next.map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
                    if let Some(w) = &webview {
                        let level = if low { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal };
                        let _ = w.set_memory_usage_level(level);
                    } else if !low {
                        // fora daqui: abrir a página no meio do redimensionamento confundiria a janela
                        let _ = proxy.send_event(Msg::Wake);
                    }
                }
            }
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                if next.is_none_or(|t| Instant::now() < t) {
                    return;
                }
                // se a página não puder agora (chamada, música, envio), tenta de novo mais tarde
                next = Some(Instant::now() + sono::DE_NOVO.min(nap));
                *flow = ControlFlow::WaitUntil(next.unwrap());
                if low && webview.is_some() && allow.is_object() && !BUSY.load(SeqCst) {
                    let token = saved_token(&config, &server);
                    let (server, turn, proxy) = (server.clone(), turn.load(SeqCst), proxy.clone());
                    if !token.is_empty() {
                        // só dorme se este servidor souber avisar o que chegar
                        std::thread::spawn(move || {
                            if let Some(now) = sono::conferir(&server, &token) {
                                let _ = proxy.send_event(Msg::Checked(turn, now));
                            }
                        });
                    }
                }
            }
            Event::UserEvent(Msg::Allow(v)) => allow = v,
            Event::UserEvent(Msg::Checked(t, now)) => {
                if let Some(w) = webview.as_ref().filter(|_| low && t == turn.load(SeqCst)) {
                    since = now;
                    let _ = w.evaluate_script(&format!("window.niteVaiDormir && window.niteVaiDormir({t})"));
                }
            }
            Event::UserEvent(Msg::Sleep(t)) => {
                if webview.is_none() || !low || t != turn.load(SeqCst) || BUSY.load(SeqCst) {
                    return;
                }
                webview = None; // fecha o WebView2 e todos os processos dele
                next = None;
                *flow = ControlFlow::Wait;
                pending = 0;
                let t = turn.fetch_add(1, SeqCst) + 1;
                sono::devolver_memoria();
                let token = saved_token(&config, &server);
                let (server, turn, reachable, proxy) = (server.clone(), turn.clone(), reachable.clone(), proxy.clone());
                std::thread::spawn(move || {
                    sono::vigiar(&server, &token, since, &reachable, || turn.load(SeqCst) == t, |count, call| {
                        let _ = proxy.send_event(Msg::News(t, count, call));
                    })
                });
            }
            Event::UserEvent(Msg::News(t, count, call)) => {
                if webview.is_some() || t != turn.load(SeqCst) {
                    return;
                }
                if call {
                    // volta à tela; a página abre e toca a ligação
                    window.set_minimized(false);
                    window.set_focus();
                    window.request_user_attention(Some(UserAttentionType::Critical));
                } else {
                    pending += count;
                    window.set_title(&format!("({}) NiteGR", if pending > 99 { "99+".into() } else { pending.to_string() }));
                    if allow["avisos"] == true {
                        window.request_user_attention(Some(UserAttentionType::Informational));
                        notifier.mostrar(&allow, pending);
                    }
                }
            }
            Event::UserEvent(Msg::Wake) => {
                if webview.is_some() {
                    return;
                }
                notifier.tirar();
                window.set_title("NiteGR");
                allow = Value::Null; // a página nova combina de novo
                let url = || if reachable.load(SeqCst) { format!("{server}/") } else { connect_page(&server, None) };
                // o navegador anterior pode ainda estar terminando de fechar
                webview = (0..5).find_map(|i| {
                    std::thread::sleep(Duration::from_millis(i * 300));
                    open_page(&window, url(), true).ok()
                });
                match &webview {
                    // minimizou de novo enquanto abria
                    Some(w) if low => {
                        let _ = w.set_memory_usage_level(MemoryUsageLevel::Low);
                        next = Some(Instant::now() + nap);
                        *flow = ControlFlow::WaitUntil(next.unwrap());
                    }
                    Some(_) => {}
                    // sem o navegador não há o que mostrar: recomeça do zero
                    None => {
                        let _ = proxy.send_event(Msg::Restart);
                    }
                }
            }
            Event::UserEvent(Msg::Load(url)) => {
                if let Some(w) = &webview {
                    let _ = w.load_url(&url);
                }
            }
            Event::UserEvent(Msg::Eval(js)) => {
                if let Some(w) = &webview {
                    let _ = w.evaluate_script(&js);
                }
            }
            Event::UserEvent(Msg::Restart) => {
                notifier.tirar();
                force_exit_later();
                stop(&mut local);
                if let Ok(exe) = std::env::current_exe() {
                    let keep = std::env::args().skip(1).filter(|a| a.starts_with("--dados=") || a.starts_with("--depurar="));
                    let _ = Command::new(exe).args(keep).arg("--reinicio=1").spawn();
                }
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}

fn saved_token(config: &Mutex<Config>, server: &str) -> String {
    config.lock().unwrap().data["sessions"][server]["token"].as_str().unwrap_or("").to_string()
}

// se o encerramento travar, o processo preso impediria abrir o NiteGR de novo
fn force_exit_later() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(3));
        unsafe { TerminateProcess(GetCurrentProcess(), 0) };
    });
}

fn stop(local: &mut Option<Local>) {
    if let Some(child) = local.as_mut().and_then(|l| l.child.as_mut()) {
        let _ = child.kill();
        let _ = child.wait();
    }
}
