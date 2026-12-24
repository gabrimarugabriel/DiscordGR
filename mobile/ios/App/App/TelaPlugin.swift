import Capacitor
import Network
import ReplayKit
import UIKit

/// Tela inicial do app, com a ponte que deixa a página pedir a transmissão da tela.
class NiteViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(TelaPlugin())
    }
}

/// A página chama `transmitir` com o endereço do servidor e um passe de uso único. O iPhone só deixa a
/// extensão capturar a tela, e ela não enxerga os dados do app: o passe vai para ela por uma conexão
/// interna do próprio aparelho (127.0.0.1), aberta só enquanto a pessoa decide começar.
@objc(TelaPlugin)
class TelaPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "TelaPlugin"
    let jsName = "Tela"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "transmitir", returnType: CAPPluginReturnPromise)
    ]
    private let entrega = Entrega()
    private var seletor: RPSystemBroadcastPickerView?

    @objc func transmitir(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), let passe = call.getString("passe"), URL(string: url) != nil else {
            return call.reject("Faltou o endereço ou o passe.")
        }
        guard let extensao = Self.idDaExtensao() else {
            return call.reject("Este app foi instalado sem a parte que transmite a tela.")
        }
        entrega.preparar(["url": url, "passe": passe]) { pronto in
            DispatchQueue.main.async {
                guard pronto else { return call.reject("Não deu para preparar a transmissão.") }
                self.abrirSeletor(extensao)
                call.resolve()
            }
        }
    }

    /// O Sideloadly troca o identificador do app ao assinar, então ele é lido do que está instalado.
    private static func idDaExtensao() -> String? {
        guard let pasta = Bundle.main.builtInPlugInsURL,
              let itens = try? FileManager.default.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil) else { return nil }
        return itens.first { $0.lastPathComponent == "Tela.appex" }.flatMap { Bundle(url: $0)?.bundleIdentifier }
    }

    private func abrirSeletor(_ extensao: String) {
        seletor?.removeFromSuperview()
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
        picker.preferredExtension = extensao
        picker.showsMicrophoneButton = false // a voz já vai pela chamada
        picker.alpha = 0.02
        picker.isUserInteractionEnabled = false
        bridge?.viewController?.view.addSubview(picker)
        seletor = picker
        let botao = picker.subviews.lazy.compactMap { $0 as? UIButton }.first
        botao?.sendActions(for: .allTouchEvents)
    }
}

/// Espera a extensão e entrega o passe uma única vez.
private final class Entrega {
    static let porta: NWEndpoint.Port = 47823
    private let fila = DispatchQueue(label: "nitegr.tela.entrega")
    private var ouvinte: NWListener?
    private var prazo: DispatchWorkItem?

    func preparar(_ dados: [String: String], pronto: @escaping (Bool) -> Void) {
        fila.async {
            self.fechar()
            guard var pacote = try? JSONSerialization.data(withJSONObject: dados) else { return pronto(false) }
            pacote.append(10)
            let opcoes = NWParameters.tcp
            opcoes.allowLocalEndpointReuse = true
            opcoes.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: Self.porta)
            guard let ouvinte = try? NWListener(using: opcoes) else { return pronto(false) }
            var avisou = false
            let avisar: (Bool) -> Void = { ok in
                if !avisou { avisou = true; pronto(ok) }
            }
            ouvinte.stateUpdateHandler = { estado in
                switch estado {
                case .ready: avisar(true)
                case .failed, .cancelled: avisar(false)
                default: break
                }
            }
            ouvinte.newConnectionHandler = { [weak self] conexao in
                guard let self else { return conexao.cancel() }
                conexao.start(queue: self.fila)
                conexao.send(content: pacote, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { erro in
                    if erro == nil { self.fechar() }
                    self.fila.asyncAfter(deadline: .now() + 2) { conexao.cancel() }
                })
            }
            self.ouvinte = ouvinte
            ouvinte.start(queue: self.fila)
            let prazo = DispatchWorkItem { [weak self] in self?.fechar() }
            self.prazo = prazo
            self.fila.asyncAfter(deadline: .now() + 180, execute: prazo)
        }
    }

    private func fechar() {
        prazo?.cancel()
        prazo = nil
        ouvinte?.cancel()
        ouvinte = nil
    }
}
