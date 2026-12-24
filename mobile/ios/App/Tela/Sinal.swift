import Foundation

/// Conversa com o servidor do NiteGR (Socket.IO por WebSocket, só o necessário).
/// Tudo acontece na fila recebida; se a internet cair, tenta voltar por 40 segundos.
final class Sinal: NSObject, URLSessionWebSocketDelegate {
    var aoReceber: ((String, [String: Any]) -> Void)?
    var aoCair: ((String?) -> Void)?

    private let fila: DispatchQueue
    private let url: URL
    private let passe: String
    private var sessao: URLSession?
    private var tarefa: URLSessionWebSocketTask?
    private var entrou = false
    private var fechado = false
    private var caiuEm: Date?
    private var ultimoSinal = Date()
    private var vigia: DispatchSourceTimer?

    init?(endereco: String, passe: String, fila: DispatchQueue) {
        guard var partes = URLComponents(string: endereco) else { return nil }
        partes.scheme = partes.scheme == "http" ? "ws" : "wss"
        partes.path = "/socket.io/"
        partes.queryItems = [URLQueryItem(name: "EIO", value: "4"), URLQueryItem(name: "transport", value: "websocket")]
        guard let url = partes.url else { return nil }
        self.url = url
        self.passe = passe
        self.fila = fila
        super.init()
        let operacoes = OperationQueue()
        operacoes.underlyingQueue = fila
        operacoes.maxConcurrentOperationCount = 1
        sessao = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: operacoes)
    }

    func ligar() {
        caiuEm = Date()
        conectar()
        let vigia = DispatchSource.makeTimerSource(queue: fila)
        vigia.schedule(deadline: .now() + 5, repeating: 5)
        vigia.setEventHandler { [weak self] in
            // o servidor chama a cada 25 s; silêncio longo é conexão morta
            guard let self, self.entrou, Date().timeIntervalSince(self.ultimoSinal) > 50, let t = self.tarefa else { return }
            self.caiu(t)
        }
        vigia.resume()
        self.vigia = vigia
    }

    func enviar(_ evento: String, _ dados: [String: Any] = [:]) {
        guard entrou, let json = try? JSONSerialization.data(withJSONObject: [evento, dados]),
              let texto = String(data: json, encoding: .utf8) else { return }
        escrever("42/tela," + texto)
    }

    func fechar() {
        fechado = true
        vigia?.cancel()
        vigia = nil
        tarefa?.cancel(with: .normalClosure, reason: nil)
        tarefa = nil
        sessao?.finishTasksAndInvalidate()
        sessao = nil
    }

    private func conectar() {
        guard !fechado, let nova = sessao?.webSocketTask(with: url) else { return }
        nova.maximumMessageSize = 1 << 20
        tarefa = nova
        ultimoSinal = Date()
        nova.resume()
        ler(nova)
    }

    private func escrever(_ texto: String) {
        guard let t = tarefa else { return }
        t.send(.string(texto)) { [weak self] erro in
            guard erro != nil, let self else { return }
            self.fila.async { self.caiu(t) }
        }
    }

    private func ler(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] resultado in
            guard let self else { return }
            self.fila.async {
                guard t === self.tarefa else { return }
                switch resultado {
                case .failure: self.caiu(t)
                case .success(let mensagem):
                    self.ultimoSinal = Date()
                    if case .string(let texto) = mensagem { self.tratar(texto) }
                    self.ler(t)
                }
            }
        }
    }

    private func tratar(_ texto: String) {
        if texto.hasPrefix("0") { // abriu: entra na parte das transmissões
            guard let json = try? JSONSerialization.data(withJSONObject: ["passe": passe]) else { return }
            escrever("40/tela," + String(decoding: json, as: UTF8.self))
        } else if texto == "2" {
            escrever("3")
        } else if texto.hasPrefix("40/tela") {
            entrou = true
            caiuEm = nil
        } else if texto.hasPrefix("44/tela,") {
            terminar(objeto(texto.dropFirst(8))?["message"] as? String)
        } else if texto.hasPrefix("41") {
            if let t = tarefa { caiu(t) }
        } else if texto.hasPrefix("42/tela,") {
            guard let lista = (try? JSONSerialization.jsonObject(with: Data(texto.dropFirst(8).utf8))) as? [Any],
                  let evento = lista.first as? String else { return }
            aoReceber?(evento, lista.dropFirst().first as? [String: Any] ?? [:])
        }
    }
    private func objeto(_ texto: Substring) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(texto.utf8))) as? [String: Any]
    }

    private func caiu(_ t: URLSessionWebSocketTask) {
        guard !fechado, t === tarefa else { return }
        t.cancel()
        tarefa = nil
        entrou = false
        let desde = caiuEm ?? Date()
        caiuEm = desde
        if Date().timeIntervalSince(desde) > 40 { return terminar("Sem conexão com o NiteGR. Confira a internet e transmita de novo.") }
        fila.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, self.tarefa == nil else { return }
            self.conectar()
        }
    }

    private func terminar(_ erro: String?) {
        guard !fechado else { return }
        fechar()
        aoCair?(erro)
    }
}
