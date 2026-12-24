import AVFoundation
import WebRTC

/// Leva o som dos aplicativos para o WebRTC, em estéreo e sem passar pelo microfone.
/// Também descobre se as vozes da chamada estão dentro desse som, para ninguém ouvir a si mesmo.
final class Som: NSObject, RTCAudioDevice {
    static let taxa = 48000.0

    // chamadas de `receber` e `marcar` vêm da mesma fila
    private let fila: DispatchQueue
    var ligado = false
    var aoTestar: ((Bool) -> Void)?

    private let trava = NSLock()
    private var destino: RTCAudioDeviceDelegate?
    private var gravando = false
    private var conversor: AVAudioConverter?
    private let saida = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Som.taxa, channels: 2, interleaved: true)!
    private var amostras = 0.0

    private var niveis: [Double] = []
    private var antes: [Double] = []
    private var ouvindoMarca = false

    init(fila: DispatchQueue) {
        self.fila = fila
        super.init()
    }

    func receber(_ sampleBuffer: CMSampleBuffer) {
        guard let formato = CMSampleBufferGetFormatDescription(sampleBuffer) else { return }
        let quadros = AVAudioFrameCount(CMSampleBufferGetNumSamples(sampleBuffer))
        let origem = AVAudioFormat(cmAudioFormatDescription: formato)
        guard quadros > 0, let entrada = AVAudioPCMBuffer(pcmFormat: origem, frameCapacity: quadros) else { return }
        entrada.frameLength = quadros
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(sampleBuffer, at: 0, frameCount: Int32(quadros), into: entrada.mutableAudioBufferList) == noErr else { return }
        if conversor == nil || conversor?.inputFormat != origem { conversor = AVAudioConverter(from: origem, to: saida) }
        let espaco = AVAudioFrameCount(Double(quadros) * Som.taxa / origem.sampleRate) + 64
        guard let conversor, let pronto = AVAudioPCMBuffer(pcmFormat: saida, frameCapacity: espaco) else { return }
        var usado = false
        var erro: NSError?
        conversor.convert(to: pronto, error: &erro) { _, estado in
            if usado { estado.pointee = .noDataNow; return nil }
            usado = true
            estado.pointee = .haveData
            return entrada
        }
        guard erro == nil, pronto.frameLength > 0 else { return }
        medir(pronto)
        entregar(pronto)
    }

    private func entregar(_ pronto: AVAudioPCMBuffer) {
        trava.lock()
        let destino = gravando ? self.destino : nil
        trava.unlock()
        guard let destino, let dados = pronto.int16ChannelData?[0] else { return }
        let bytes = Int(pronto.frameLength) * 4
        let mudo = !ligado
        var marcas = AudioUnitRenderActionFlags()
        var tempo = AudioTimeStamp()
        tempo.mSampleTime = amostras
        tempo.mHostTime = mach_absolute_time()
        tempo.mFlags = [.sampleTimeValid, .hostTimeValid]
        amostras += Double(pronto.frameLength)
        // Em estéreo é preciso copiar por aqui: o caminho direto do WebRTC lê só metade das amostras.
        _ = destino.deliverRecordedData(&marcas, &tempo, 0, pronto.frameLength, nil, nil) { _, _, _, _, lista, _ in
            guard let alvo = lista.pointee.mBuffers.mData else { return noErr }
            let cabe = min(bytes, Int(lista.pointee.mBuffers.mDataByteSize))
            if mudo { memset(alvo, 0, cabe) } else { memcpy(alvo, dados, cabe) }
            return noErr
        }
    }

    // ---------- teste das vozes: o app toca um apito agudo e aqui se vê se ele chegou ----------
    func marcar(_ ligada: Bool) {
        if ligada {
            antes = niveis
            niveis = []
            ouvindoMarca = true
        } else if ouvindoMarca {
            ouvindoMarca = false
            let durante = Som.meio(niveis), base = Som.meio(antes)
            aoTestar?(durante > -85 && durante - base > 12)
        }
    }
    private static func meio(_ v: [Double]) -> Double { v.isEmpty ? -140 : v.sorted()[v.count / 2] }

    /// Força do apito de 16,5 kHz neste pedaço, em decibéis (Goertzel).
    private func medir(_ pronto: AVAudioPCMBuffer) {
        guard let dados = pronto.int16ChannelData?[0] else { return }
        let n = Int(pronto.frameLength)
        let coef = 2 * cos(2 * Double.pi * 16500 / Som.taxa)
        var a = 0.0, b = 0.0
        for i in 0..<n {
            let c = Double(dados[i * 2]) / 32768 + coef * a - b
            b = a
            a = c
        }
        let forca = (a * a + b * b - coef * a * b) * 4 / Double(n * n)
        niveis.append(10 * log10(max(forca, 1e-14)))
        if niveis.count > 120 { niveis.removeFirst(niveis.count - 120) }
    }

    // ---------- RTCAudioDevice: só existe entrada; a extensão nunca toca som ----------
    var deviceInputSampleRate: Double { Som.taxa }
    var inputIOBufferDuration: TimeInterval { 0.02 }
    var inputNumberOfChannels: Int { 2 }
    var inputLatency: TimeInterval { 0 }
    var deviceOutputSampleRate: Double { Som.taxa }
    var outputIOBufferDuration: TimeInterval { 0.02 }
    var outputNumberOfChannels: Int { 1 }
    var outputLatency: TimeInterval { 0 }
    private(set) var isInitialized = false
    private(set) var isPlayoutInitialized = false
    private(set) var isPlaying = false
    private(set) var isRecordingInitialized = false
    var isRecording: Bool { trava.lock(); defer { trava.unlock() }; return gravando }

    func initialize(with delegate: RTCAudioDeviceDelegate) -> Bool {
        trava.lock(); defer { trava.unlock() }
        destino = delegate
        isInitialized = true
        return true
    }
    func terminateDevice() -> Bool {
        trava.lock(); defer { trava.unlock() }
        destino = nil
        gravando = false
        isInitialized = false
        return true
    }
    func initializePlayout() -> Bool { isPlayoutInitialized = true; return true }
    func startPlayout() -> Bool { isPlaying = true; return true }
    func stopPlayout() -> Bool { isPlaying = false; isPlayoutInitialized = false; return true }
    func initializeRecording() -> Bool { isRecordingInitialized = true; return true }
    func startRecording() -> Bool { trava.lock(); gravando = true; trava.unlock(); return true }
    func stopRecording() -> Bool { trava.lock(); gravando = false; trava.unlock(); isRecordingInitialized = false; return true }
}
