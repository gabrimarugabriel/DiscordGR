import CoreMedia
import ReplayKit
import WebRTC
import os

/// Transforma a tela em vídeo (pelo chip do iPhone, em H.264) e manda direto para cada pessoa da sala.
/// A Apple dá só 50 MB de memória para a extensão, por isso nenhum quadro fica guardado além do último.
final class Emissor: NSObject {
    var aoAcabar: ((String?) -> Void)?

    private struct Qualidade {
        var lado = 1080
        var fps = 60
        var bitrate = 9_000_000
    }
    private final class Pessoa {
        let id: String
        var pc: RTCPeerConnection!
        var ponte: Ponte!
        var esperando: [RTCIceCandidate] = []
        var temResposta = false
        var tentativa: DispatchWorkItem?
        init(_ id: String) { self.id = id }
    }

    private let fila = DispatchQueue(label: "nitegr.tela", qos: .userInteractive)
    private let filaDoSom = DispatchQueue(label: "nitegr.tela.som", qos: .userInteractive)
    private let filaDoVideo = DispatchQueue(label: "nitegr.tela.video", qos: .userInteractive)

    private var sinal: Sinal?
    private var fabrica: RTCPeerConnectionFactory?
    private lazy var som = Som(fila: filaDoSom)
    private var fonte: RTCVideoSource?
    private var video: RTCVideoTrack?
    private var audio: RTCAudioTrack?
    private var pessoas: [String: Pessoa] = [:]
    private var ice: [RTCIceServer] = []
    private var qualidade = Qualidade()
    private var nitido = false
    private var querSom = true
    private var vazamento = false
    private var respondeuTeste = false
    private var encerrado = false
    private var relogio: DispatchSourceTimer?

    // só na filaDoVideo
    private let camera = RTCVideoCapturer()
    private var saida: RTCVideoSource?
    private var ultimo: (buffer: CVPixelBuffer, rotacao: RTCVideoRotation)?
    private var ultimoTempo: Int64 = 0
    private var medida = (largura: 0, altura: 0)
    private var alvo = Qualidade()
    private var reducao = 1.0
    private var apertos = 0

    // ---------- começo e fim ----------
    func comecar(endereco: String, passe: String) {
        fila.async {
            guard !self.encerrado, let sinal = Sinal(endereco: endereco, passe: passe, fila: self.fila) else { return }
            sinal.aoReceber = { [weak self] evento, dados in self?.tratar(evento, dados) }
            sinal.aoCair = { [weak self] erro in self?.acabar(erro) }
            self.sinal = sinal
            sinal.ligar()
        }
    }

    /// A pessoa parou pelo próprio iPhone. Espera um instante para o aviso sair antes de o sistema fechar tudo.
    func encerrar() {
        let avisou = fila.sync { () -> Bool in
            guard !encerrado else { return false }
            sinal?.enviar("fim")
            return true
        }
        guard avisou else { return }
        Thread.sleep(forTimeInterval: 0.25)
        fila.sync { limpar() }
    }
    private func acabar(_ erro: String?) {
        guard !encerrado else { return }
        limpar()
        let avisar = aoAcabar
        DispatchQueue.main.async { avisar?(erro) } // fora da fila: o sistema chama `encerrar` em seguida
    }
    private func limpar() {
        guard !encerrado else { return }
        encerrado = true
        relogio?.cancel()
        relogio = nil
        for p in pessoas.values { p.tentativa?.cancel(); p.pc.close() }
        pessoas.removeAll()
        sinal?.fechar()
        filaDoVideo.async { self.saida = nil; self.ultimo = nil }
    }

    // ---------- o que o servidor manda ----------
    private func tratar(_ evento: String, _ dados: [String: Any]) {
        guard !encerrado else { return }
        switch evento {
        case "inicio":
            lerAjuste(dados)
            ice = (dados["iceServers"] as? [[String: Any]] ?? []).compactMap(Self.servidorIce)
            if fabrica == nil { preparar() } else { pessoas.values.forEach { $0.pc.setConfiguration(configuracao()) } }
            atualizar(dados["quem"] as? [String] ?? [])
        case "quem":
            atualizar(dados["quem"] as? [String] ?? [])
        case "sinal":
            receberSinal(dados)
        case "ajuste":
            lerAjuste(dados)
            if dados["forcar"] as? Bool == true { vazamento = false; respondeuTeste = true }
            filaDoVideo.async { self.reducao = 1; self.apertos = 0; self.medida = (0, 0) }
            aplicarSom()
            pessoas.values.forEach(ajustarEnvio)
        case "marca":
            let ligada = dados["ligada"] as? Bool ?? false
            filaDoSom.async { self.som.marcar(ligada) }
        case "parar":
            acabar(nil)
        default: break
        }
    }
    private func lerAjuste(_ dados: [String: Any]) {
        if let q = dados["qualidade"] as? [String: Any] {
            qualidade = Qualidade(lado: Self.inteiro(q["height"]) ?? 1080, fps: Self.inteiro(q["fps"]) ?? 60, bitrate: Self.inteiro(q["bitrate"]) ?? 9_000_000)
        }
        if let modo = dados["modo"] as? String { nitido = modo == "sharp" }
        if let s = dados["som"] as? Bool { querSom = s }
        let nova = qualidade
        filaDoVideo.async { self.alvo = nova }
    }
    private static func inteiro(_ v: Any?) -> Int? { (v as? NSNumber)?.intValue }
    private static func servidorIce(_ s: [String: Any]) -> RTCIceServer? {
        let urls = s["urls"] as? [String] ?? (s["urls"] as? String).map { [$0] } ?? []
        guard !urls.isEmpty else { return nil }
        return RTCIceServer(urlStrings: urls, username: s["username"] as? String, credential: s["credential"] as? String)
    }

    // ---------- WebRTC ----------
    private func preparar() {
        som.aoTestar = { [weak self] vazou in
            guard let self else { return }
            self.fila.async {
                guard !self.respondeuTeste else { return }
                self.respondeuTeste = true
                self.vazamento = vazou
                if vazou && self.querSom { self.sinal?.enviar("aviso", ["tipo": "voz"]) }
                self.aplicarSom()
            }
        }
        let fabrica = RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(), decoderFactory: RTCDefaultVideoDecoderFactory(), audioDevice: som)
        self.fabrica = fabrica
        let fonte = fabrica.videoSource(forScreenCast: false)
        self.fonte = fonte
        video = fabrica.videoTrack(with: fonte, trackId: "tela-video")
        // o som dos aplicativos vai como é: sem os filtros feitos para voz
        let semFiltro = RTCMediaConstraints(mandatoryConstraints: [
            "googEchoCancellation": "false", "googAutoGainControl": "false",
            "googNoiseSuppression": "false", "googHighpassFilter": "false"
        ], optionalConstraints: nil)
        audio = fabrica.audioTrack(with: fabrica.audioSource(with: semFiltro), trackId: "tela-som")
        filaDoVideo.async { self.saida = fonte }

        let relogio = DispatchSource.makeTimerSource(queue: fila)
        relogio.schedule(deadline: .now() + 0.5, repeating: 0.5)
        relogio.setEventHandler { [weak self] in self?.filaDoVideo.async { self?.cuidar() } }
        relogio.resume()
        self.relogio = relogio

        testarSom(tentativas: 3)
    }
    /// O som fica mudo até o teste dizer que as vozes da chamada não estão nele.
    private func testarSom(tentativas: Int) {
        guard !encerrado, !respondeuTeste else { return }
        guard tentativas > 0 else {
            respondeuTeste = true
            vazamento = true
            if querSom { sinal?.enviar("aviso", ["tipo": "voz"]) }
            return aplicarSom()
        }
        fila.asyncAfter(deadline: .now() + 1) { [weak self] in
            guard let self, !self.encerrado, !self.respondeuTeste else { return }
            self.sinal?.enviar("aviso", ["tipo": "marca"])
            self.fila.asyncAfter(deadline: .now() + 4) { self.testarSom(tentativas: tentativas - 1) }
        }
    }
    private func aplicarSom() {
        let liga = querSom && respondeuTeste && !vazamento
        filaDoSom.async { self.som.ligado = liga }
    }

    private func configuracao() -> RTCConfiguration {
        let c = RTCConfiguration()
        c.iceServers = ice
        c.sdpSemantics = .unifiedPlan
        c.bundlePolicy = .maxBundle
        c.continualGatheringPolicy = .gatherContinually // acompanha a troca do Wi-Fi para o 4G
        return c
    }

    private func atualizar(_ quem: [String]) {
        for (id, p) in pessoas where !quem.contains(id) {
            p.tentativa?.cancel()
            p.pc.close()
            pessoas[id] = nil
        }
        for id in quem where pessoas[id] == nil { abrir(id) }
    }

    private func abrir(_ id: String) {
        guard let fabrica, let video, let audio else { return }
        let p = Pessoa(id)
        p.ponte = Ponte(
            candidato: { [weak self] c in
                self?.fila.async {
                    self?.sinal?.enviar("sinal", ["para": id, "candidate": ["candidate": c.sdp, "sdpMid": c.sdpMid ?? "0", "sdpMLineIndex": Int(c.sdpMLineIndex)]])
                }
            },
            estado: { [weak self, weak p] estado in
                self?.fila.async { if let p { self?.vigiar(p, estado) } }
            })
        let nenhuma = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let pc = fabrica.peerConnection(with: configuracao(), constraints: nenhuma, delegate: p.ponte) else { return }
        p.pc = pc
        pessoas[id] = p
        let envio = RTCRtpTransceiverInit()
        envio.direction = .sendOnly
        envio.streamIds = ["tela"]
        let tv = pc.addTransceiver(with: video, init: envio)
        pc.addTransceiver(with: audio, init: envio)
        // H.264 primeiro: é o que o chip do iPhone faz sem esquentar
        let codecs = fabrica.rtpSenderCapabilities(forKind: "video").codecs
        let h264 = codecs.filter { $0.name.uppercased() == "H264" }
        let resto = codecs.filter { $0.name.uppercased() != "H264" }
        try? tv?.setCodecPreferences(h264 + resto, error: ())
        ofertar(p, novo: true)
    }

    private func ofertar(_ p: Pessoa, novo: Bool) {
        let pedido = RTCMediaConstraints(mandatoryConstraints: novo ? nil : ["IceRestart": "true"], optionalConstraints: nil)
        p.temResposta = false
        p.pc.offer(for: pedido) { [weak self, weak p] sdp, _ in
            guard let self, let p, let sdp else { return }
            p.pc.setLocalDescription(sdp) { erro in
                guard erro == nil else { return }
                self.fila.async {
                    self.sinal?.enviar("sinal", ["para": p.id, "novo": novo, "description": ["type": "offer", "sdp": sdp.sdp]])
                }
            }
        }
        // a resposta pode se perder: insiste enquanto não conectar
        p.tentativa?.cancel()
        let tentativa = DispatchWorkItem { [weak self, weak p] in
            guard let self, let p, self.pessoas[p.id] === p, p.pc.connectionState != .connected else { return }
            self.recomecar(p)
        }
        p.tentativa = tentativa
        fila.asyncAfter(deadline: .now() + 12, execute: tentativa)
    }
    private func recomecar(_ p: Pessoa) {
        p.tentativa?.cancel()
        p.pc.close()
        pessoas[p.id] = nil
        abrir(p.id)
    }

    private func vigiar(_ p: Pessoa, _ estado: RTCPeerConnectionState) {
        guard !encerrado, pessoas[p.id] === p else { return }
        switch estado {
        case .connected:
            p.tentativa?.cancel()
            ajustarEnvio(p)
            repetirUltimo()
        case .failed:
            if p.pc.signalingState == .stable { ofertar(p, novo: false) } else { recomecar(p) }
        default: break
        }
    }

    private func receberSinal(_ dados: [String: Any]) {
        guard let de = dados["de"] as? String, let p = pessoas[de] else { return }
        if let d = dados["description"] as? [String: Any], d["type"] as? String == "answer", let sdp = d["sdp"] as? String {
            guard p.pc.signalingState == .haveLocalOffer else { return }
            let resposta = RTCSessionDescription(type: .answer, sdp: Self.semTravas(sdp))
            p.pc.setRemoteDescription(resposta) { [weak self, weak p] erro in
                self?.fila.async {
                    guard let self, let p, self.pessoas[p.id] === p, erro == nil else { return }
                    p.temResposta = true
                    p.esperando.forEach { p.pc.add($0) { _ in } }
                    p.esperando = []
                    self.ajustarEnvio(p)
                }
            }
        } else if let c = dados["candidate"] as? [String: Any], let texto = c["candidate"] as? String {
            let candidato = RTCIceCandidate(sdp: texto, sdpMLineIndex: Int32(Self.inteiro(c["sdpMLineIndex"]) ?? 0), sdpMid: c["sdpMid"] as? String)
            if p.temResposta { p.pc.add(candidato) { _ in } } else { p.esperando.append(candidato) }
        }
    }

    /// Os navegadores anunciam H.264 "nível 3.1", e o WebRTC obedece cortando os quadros por segundo em
    /// telas grandes. Eles aceitam muito mais do que isso, então o nível vira 5.2. O som sobe para 192 kbps.
    static func semTravas(_ sdp: String) -> String {
        var novo = sdp.replacingOccurrences(of: "(profile-level-id=[0-9a-fA-F]{4})[0-9a-fA-F]{2}", with: "$134", options: .regularExpression)
        if let r = novo.range(of: "a=rtpmap:[0-9]+ opus/48000", options: .regularExpression) {
            let pt = novo[r].dropFirst("a=rtpmap:".count).prefix { $0.isNumber }
            novo = novo.replacingOccurrences(of: "a=fmtp:\(pt) ", with: "a=fmtp:\(pt) maxaveragebitrate=192000;")
        }
        return novo
    }

    private func ajustarEnvio(_ p: Pessoa) {
        for envio in p.pc.senders {
            let parametros = envio.parameters
            guard let primeiro = parametros.encodings.first else { continue }
            if envio.track?.kind == "video" {
                primeiro.maxBitrateBps = NSNumber(value: qualidade.bitrate)
                primeiro.maxFramerate = NSNumber(value: qualidade.fps)
                parametros.degradationPreference = NSNumber(value: (nitido ? RTCDegradationPreference.maintainResolution : .maintainFramerate).rawValue)
            } else {
                primeiro.maxBitrateBps = NSNumber(value: 192_000)
            }
            envio.parameters = parametros
        }
        // começa alto em vez de subir aos poucos; a rede de cada pessoa ainda pode reduzir
        _ = p.pc.setBweMinBitrateBps(NSNumber(value: 300_000), currentBitrateBps: NSNumber(value: min(8_000_000, qualidade.bitrate / 2)), maxBitrateBps: NSNumber(value: qualidade.bitrate + 1_000_000))
    }

    // ---------- tela e som ----------
    func som(_ sampleBuffer: CMSampleBuffer) {
        filaDoSom.async { self.som.receber(sampleBuffer) }
    }

    func quadro(_ sampleBuffer: CMSampleBuffer) {
        guard let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let lado = (CMGetAttachment(sampleBuffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)?.uint32Value
        let tempo = CMTimeConvertScale(CMSampleBufferGetPresentationTimeStamp(sampleBuffer), timescale: 1_000_000_000, method: .default).value
        filaDoVideo.sync {
            let rotacao = Self.rotacao(lado)
            ultimo = (buffer, rotacao)
            mandar(buffer, rotacao, tempo)
        }
    }
    private static func rotacao(_ valor: UInt32?) -> RTCVideoRotation {
        switch valor.flatMap(CGImagePropertyOrientation.init(rawValue:)) {
        case .down, .downMirrored: return ._180
        case .left, .leftMirrored: return ._90
        case .right, .rightMirrored: return ._270
        default: return ._0
        }
    }

    private func mandar(_ buffer: CVPixelBuffer, _ rotacao: RTCVideoRotation, _ tempo: Int64) {
        guard let saida else { return }
        let largura = CVPixelBufferGetWidth(buffer), altura = CVPixelBufferGetHeight(buffer)
        if medida != (largura, altura) {
            medida = (largura, altura)
            // o lado menor manda: 1080p é 1080 de largura com o iPhone em pé. Nunca aumenta a imagem.
            let escala = min(1, Double(alvo.lado) / Double(min(largura, altura))) * reducao
            let par: (Int) -> Int32 = { Int32((Double($0) * escala / 2).rounded(.down) * 2) }
            saida.adaptOutputFormat(toWidth: par(largura), height: par(altura), fps: Int32(alvo.fps))
        }
        let agora = max(tempo, ultimoTempo + 1_000_000)
        ultimoTempo = agora
        let quadro = RTCVideoFrame(buffer: RTCCVPixelBuffer(pixelBuffer: buffer), rotation: rotacao, timeStampNs: agora)
        saida.capturer(camera, didCapture: quadro)
    }
    private static var agora: Int64 { CMTimeConvertScale(CMClockGetTime(CMClockGetHostTimeClock()), timescale: 1_000_000_000, method: .default).value }

    /// Tela parada não gera quadros: repete o último para quem acabou de chegar não ver tudo preto.
    private func repetirUltimo() {
        filaDoVideo.async { if let u = self.ultimo { self.mandar(u.buffer, u.rotacao, Self.agora) } }
    }
    private func cuidar() {
        if let u = ultimo, Self.agora - ultimoTempo > 450_000_000 { mandar(u.buffer, u.rotacao, Self.agora) }
        // perto do limite de memória, é melhor reduzir a imagem do que o iPhone encerrar tudo
        let livre = os_proc_available_memory()
        apertos = livre > 0 && livre < 7_000_000 ? apertos + 1 : 0
        if apertos >= 3, reducao > 0.4 {
            apertos = 0
            reducao *= 0.75
            medida = (0, 0)
            fila.async { self.sinal?.enviar("aviso", ["tipo": "memoria"]) }
        }
    }
}

/// Repassa os avisos de cada conexão.
private final class Ponte: NSObject, RTCPeerConnectionDelegate {
    private let candidato: (RTCIceCandidate) -> Void
    private let estado: (RTCPeerConnectionState) -> Void
    init(candidato: @escaping (RTCIceCandidate) -> Void, estado: @escaping (RTCPeerConnectionState) -> Void) {
        self.candidato = candidato
        self.estado = estado
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) { candidato(candidate) }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) { estado(newState) }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}
