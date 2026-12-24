import Network
import ReplayKit

/// Ponto de entrada da extensão: o iPhone entrega aqui cada quadro da tela e o som dos aplicativos.
class SampleHandler: RPBroadcastSampleHandler {
    private let emissor = Emissor()
    private let fila = DispatchQueue(label: "nitegr.tela.inicio")
    private var acabou = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        emissor.aoAcabar = { [weak self] erro in self?.acabar(erro) }
        buscarPasse(tentativas: 8)
    }

    override func broadcastFinished() {
        acabou = true
        emissor.encerrar()
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with tipo: RPSampleBufferType) {
        switch tipo {
        case .video: emissor.quadro(sampleBuffer)
        case .audioApp: emissor.som(sampleBuffer)
        default: break // o microfone já vai pela chamada
        }
    }

    /// O app do NiteGR espera nesta porta interna com o passe da transmissão.
    private func buscarPasse(tentativas: Int) {
        let conexao = NWConnection(host: "127.0.0.1", port: 47823, using: .tcp)
        var terminou = false
        let falhar = { [weak self] in
            guard !terminou else { return }
            terminou = true
            conexao.cancel()
            guard let self, !self.acabou else { return }
            if tentativas > 1 {
                self.fila.asyncAfter(deadline: .now() + 0.5) { self.buscarPasse(tentativas: tentativas - 1) }
            } else {
                self.acabar("Abra o NiteGR, entre na chamada e toque em Transmitir tela.")
            }
        }
        conexao.stateUpdateHandler = { estado in
            switch estado {
            case .failed, .waiting: falhar()
            default: break
            }
        }
        conexao.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] dados, _, _, _ in
            guard !terminou, let dados,
                  let passe = try? JSONSerialization.jsonObject(with: dados) as? [String: String],
                  let endereco = passe["url"], let codigo = passe["passe"] else { return falhar() }
            terminou = true
            conexao.cancel()
            self?.emissor.comecar(endereco: endereco, passe: codigo)
        }
        conexao.start(queue: fila)
        fila.asyncAfter(deadline: .now() + 3, execute: falhar)
    }

    private func acabar(_ erro: String?) {
        guard !acabou else { return }
        acabou = true
        if let erro {
            finishBroadcastWithError(NSError(domain: "NiteGR", code: 1, userInfo: [NSLocalizedFailureReasonErrorKey: erro, NSLocalizedDescriptionKey: erro]))
        } else {
            // sem erro nenhum, o iPhone encerra sem mostrar uma janela de falha
            perform(#selector(RPBroadcastSampleHandler.finishBroadcastWithError(_:)), with: nil)
        }
    }
}
