// O programa dormindo: sem página aberta, só esta janela perguntando ao servidor se chegou algo
// (server/espera.js) e mostrando o aviso do Windows.
use crate::{agent, device_id, direct, wide};
use serde_json::Value;
use std::{
    sync::atomic::{AtomicBool, AtomicIsize, Ordering::SeqCst},
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::{LibraryLoader::GetModuleHandleW, Memory::*},
    UI::{Shell::*, WindowsAndMessaging::*},
};

/// Tempo minimizado antes de dormir, e o intervalo entre as tentativas quando a página não pode.
pub const DEPOIS: Duration = Duration::from_secs(60);
pub const DE_NOVO: Duration = Duration::from_secs(30);

enum Resposta {
    Certa { agora: i64, avisar: i64, ligacao: bool },
    SemSessao,
    Falhou,
}

/// A chave da sessão vai no cabeçalho, nunca no endereço.
fn perguntar(rede: &ureq::Agent, server: &str, token: &str, aparelho: &str, desde: Option<i64>) -> Resposta {
    let mut url = format!("{}/api/espera", direct(server));
    if let Some(d) = desde {
        url += &format!("?desde={d}");
    }
    let r = rede.get(&url).set("Authorization", &format!("Bearer {token}")).set("X-NiteGR-Aparelho", aparelho).call();
    let texto = match r {
        Ok(r) if r.status() == 200 => r.into_string().unwrap_or_default(),
        Err(ureq::Error::Status(401 | 403, _)) => return Resposta::SemSessao,
        _ => return Resposta::Falhou,
    };
    let v: Value = serde_json::from_str(&texto).unwrap_or_default();
    match v["agora"].as_i64() {
        Some(agora) => Resposta::Certa { agora, avisar: v["avisar"].as_i64().unwrap_or(0), ligacao: v["ligacao"] == true },
        None => Resposta::Falhou, // servidor antigo: não conhece este endereço
    }
}

/// Antes de fechar a página: este servidor sabe avisar? Devolve a hora dele, ponto de partida do sono.
pub fn conferir(server: &str, token: &str) -> Option<i64> {
    match perguntar(&agent(10)?, server, token, &device_id(), None) {
        // tocando agora: a página que está aberta cuida disso
        Resposta::Certa { agora, ligacao: false, .. } => Some(agora),
        _ => None,
    }
}

/// Fica perguntando até a janela acordar. O servidor segura cada pergunta por uns 25 s.
pub fn vigiar(server: &str, token: &str, mut desde: i64, alcance: &AtomicBool, dormindo: impl Fn() -> bool, chegou: impl Fn(i64, bool)) {
    let Some(rede) = agent(45) else { return };
    let aparelho = device_id();
    let mut falhas = 0;
    alcance.store(true, SeqCst);
    while dormindo() {
        let r = perguntar(&rede, server, token, &aparelho, Some(desde));
        if !dormindo() {
            return;
        }
        match r {
            Resposta::Certa { agora, avisar, ligacao } => {
                alcance.store(true, SeqCst);
                falhas = 0;
                desde = agora;
                if avisar > 0 || ligacao {
                    chegou(avisar, ligacao);
                }
                // numa enxurrada de mensagens, junta em vez de avisar uma por uma
                std::thread::sleep(Duration::from_secs(if avisar > 0 { 4 } else { 1 }));
            }
            // saiu da conta em outro aparelho ou foi suspensa: a página conta isso quando a pessoa voltar
            Resposta::SemSessao => return,
            Resposta::Falhou => {
                falhas = (falhas + 1).min(4);
                alcance.store(false, SeqCst);
                std::thread::sleep(Duration::from_secs(15 * falhas));
            }
        }
    }
}

const HEAP_OPTIMIZE_RESOURCES_VERSION: u32 = 1;

/// Devolve ao Windows os blocos livres que o WebView2 deixou nas pilhas de memória deste programa.
/// Não mexe no que está em uso nem empurra nada para o disco.
pub fn devolver_memoria() {
    let info = [HEAP_OPTIMIZE_RESOURCES_VERSION, 0u32]; // {Version, Flags}
    unsafe {
        HeapSetInformation(std::ptr::null_mut(), HeapOptimizeResources, (&raw const info).cast(), size_of_val(&info));
    }
}

// ---------- aviso do Windows ----------
const CLIQUE: u32 = WM_APP + 1;
const CLICOU_NO_AVISO: u32 = WM_USER + 5; // NIN_BALLOONUSERCLICK
static JANELA: AtomicIsize = AtomicIsize::new(0);

/// O ícone perto do relógio só existe enquanto há aviso; clicar nele, ou no aviso, abre o NiteGR.
pub struct Aviso {
    dona: HWND,
}

unsafe extern "system" fn receber(h: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == CLIQUE && [WM_LBUTTONUP, CLICOU_NO_AVISO].contains(&(l as u32)) {
        let janela = JANELA.load(SeqCst) as HWND;
        ShowWindow(janela, SW_RESTORE);
        SetForegroundWindow(janela);
        return 0;
    }
    DefWindowProcW(h, msg, w, l)
}

fn copiar(texto: &str, destino: &mut [u16]) {
    let fim = destino.len() - 1;
    for (d, c) in destino[..fim].iter_mut().zip(texto.encode_utf16()) {
        *d = c;
    }
}

impl Aviso {
    pub fn novo(janela: isize) -> Self {
        JANELA.store(janela, SeqCst);
        let classe = wide("NiteGRAviso");
        let dona = unsafe {
            let modulo = GetModuleHandleW(std::ptr::null());
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(receber), hInstance: modulo, lpszClassName: classe.as_ptr(), ..std::mem::zeroed() });
            CreateWindowExW(0, classe.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0, HWND_MESSAGE, std::ptr::null_mut(), modulo, std::ptr::null())
        };
        Aviso { dona }
    }

    fn dados(&self) -> NOTIFYICONDATAW {
        NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: self.dona, uID: 1, ..unsafe { std::mem::zeroed() } }
    }

    /// `combinado` vem da página: os textos no idioma da pessoa e se o som está ligado.
    pub fn mostrar(&self, combinado: &Value, quantas: i64) {
        let texto = if quantas == 1 { combinado["uma"].as_str().unwrap_or("Você tem uma mensagem nova.").to_string() } else {
            combinado["varias"].as_str().unwrap_or("Você tem {0} mensagens novas.").replace("{0}", &quantas.to_string())
        };
        let mut d = self.dados();
        d.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
        d.uCallbackMessage = CLIQUE;
        d.hIcon = unsafe { LoadIconW(GetModuleHandleW(std::ptr::null()), 1 as _) };
        copiar("NiteGR", &mut d.szTip);
        unsafe { Shell_NotifyIconW(NIM_ADD, &d) }; // se já existe, falha sem fazer nada
        d.uFlags = NIF_INFO;
        d.dwInfoFlags = NIIF_USER | NIIF_RESPECT_QUIET_TIME | if combinado["som"] == true { 0 } else { NIIF_NOSOUND };
        copiar("NiteGR", &mut d.szInfoTitle);
        copiar(&texto, &mut d.szInfo);
        unsafe { Shell_NotifyIconW(NIM_MODIFY, &d) };
    }

    pub fn tirar(&self) {
        unsafe { Shell_NotifyIconW(NIM_DELETE, &self.dados()) };
    }
}
