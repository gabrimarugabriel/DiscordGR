# NiteGR na Oracle Cloud (free, sempre ligado)

Este é o caminho recomendado para rodar o servidor 24/7 **sem pagar**. O app continua sendo o mesmo; só muda onde o `node server.js` roda.

## Por que Oracle e não Render/Fly/Google?

| Nuvem | Problema para o NiteGR |
|---|---|
| Render free | Dorme após 15 min sem tráfego; Socket.IO e banco local não são confiáveis |
| Fly.io | Não tem mais free tier para contas novas (só trial curto) |
| Railway | Sem plano free utilizável |
| Google e2-micro free | 1 GB de RAM — Node + SQLite + modelos de moderação estouram |
| **Oracle Always Free** | **VM ARM ligada o mês inteiro, 2 OCPU / 12 GB, 200 GB de disco, $0** |

> Em 2026 a Oracle reduziu a cota ARM de 4/24 para **2 OCPU / 12 GB**. Ainda é muito para este app. Contas antigas podem continuar com 4/24. Normalmente pede cartão só para verificação (sem cobrança dentro da cota).

## 0. Criar a conta (faça antes da VM)

1. Abra `https://www.oracle.com/cloud/free/` e clique em **Start for free**.
2. Informe país, e-mail e aceite os termos. Abra o link de verificação do e-mail.
3. Preencha nome, senha e **Cloud Account Name** (o nome da sua tenancy — anote, é com ele que você entra depois).
   - Senha: 8 a 40 caracteres, com maiúscula, minúscula, número e símbolo; sem espaços, sem seu nome/e-mail e sem `` ` ~ < > \ ``.
4. Escolha a **Home Region com calma: não dá para trocar depois**. É onde a VM Always Free pode ser criada.
   - No Brasil: `sa-saopaulo-1` (São Paulo) dá a menor latência.
   - Se priorizar capacidade ARM livre, `us-phoenix-1`, `us-ashburn-1` ou `eu-frankfurt-1` costumam ter mais chances.
5. Endereço: digite **exatamente** como aparece no extrato do cartão.
   - A documentação da Oracle ainda diz que o Brasil deve usar **CPF** (`xxxxxxxxx-xx`).
   - Porém, em **nov/2026** o formulário tem aparecido só com **Customer type = Corporate**, exigindo **CNPJ** (`00.000.000/0001-00`) e recusando CPF. Se aparecer o campo **Customer type**, tente selecionar **Individual**; se só existir Corporate e você não tem CNPJ, não invente um — recarregue em outra aba/navegador, tente de novo em outro dia ou use o **Chat** da Oracle para pedir a conta free como pessoa física. MEI com CNPJ válido pode seguir normalmente com os dados da empresa.
6. Celular: confirme por SMS com DDD + código do país (`+55...`).
7. **Add payment verification method → Credit Card**: cartão de crédito/débito real (não aceita virtual nem pré-pago). Nome do titular e endereço precisam bater com o banco.
   - A Oracle faz uma autorização temporária (ex.: ~US$ 15) que some sozinha em até 3 a 5 dias. **Não é cobrança**; o cartão só é debitado se você fizer upgrade da conta.
8. Marque o acordo e clique em **Start my free trial**. Espere o e-mail “Get Started” (pode levar alguns minutos) e entre em `https://cloud.oracle.com` com o Cloud Account Name, o e-mail e a senha.

> Dica: use um e-mail novo, digite tudo manualmente (sem autopreenchimento) e tenha o cartão e o celular por perto. Um e-mail = uma conta.

> Os US$ 300 de crédito duram 30 dias, mas a conta e os recursos Always Free **continuam depois disso** sem interrupção. Só não crie recursos pagos.

## 1. Criar a VM

1. Console → **Compute → Instances → Create Instance**.
2. Configuração:
   - **Name:** `nitegr`
   - **Image:** Ubuntu 24.04 **ARM** (a imagem diz `aarch64`)
   - **Shape:** `VM.Standard.A1.Flex`
   - **OCPUs:** `2` (se der erro de capacidade, tente `1`; ainda sobra)
   - **Memory:** `12 GB` (ou `6 GB` se usar 1 OCPU)
   - **Boot volume:** `50 GB` (você tem 200 GB free no total)
   - **SSH keys:** gere uma chave e baixe o `.ppk`/`.pem`
3. Clique em Create.

### Deu “Out of capacity”?

É comum no free tier. Tente:

- outra **Availability Domain**;
- outra **Availability Domain** primeiro; some contas free também permitem adicionar outra região, mas a **home region nunca muda**;
- 1 OCPU / 6 GB em vez de 2/12;
- repetir em outro horário (a capacidade libera aos poucos).

## 2. Abrir as portas (duas camadas!)

O Oracle tem firewall **duplo**. Precisa liberar nos dois lugares.

### No Oracle (VCN / Security List)

Console → Networking → Virtual Cloud Networks → sua VCN → Security Lists → **Add Ingress Rules**:

| Porta | Protocolo | Origem | Para quê |
|---|---|---|---|
| 22 | TCP | seu IP | SSH |
| 3000 | TCP | 0.0.0.0/0 | app (Electron) |
| 3443 | TCP | 0.0.0.0/0 | HTTPS no navegador |
| 3478 | TCP + UDP | 0.0.0.0/0 | TURN (voz) |
| 49152-65535 | UDP | 0.0.0.0/0 | relay do TURN |

### No Ubuntu (ufw)

O script abaixo já faz isso por você.

## 3. Subir os arquivos e instalar

No seu PC (PowerShell, na pasta do projeto):

```powershell
scp -r . ubuntu@IP_DA_VM:/home/ubuntu/nitegr
```

Na VM (via SSH):

```bash
sudo bash /home/ubuntu/nitegr/deploy/oracle/instalar.sh /home/ubuntu/nitegr
```

O script:

- instala Node 24 LTS (compatível com `node:sqlite`), rsync e ufw;
- cria o usuário `nitegr` e instala em `/opt/nitegr`;
- instala só dependências de produção (moderação por imagem fica desligada para economizar RAM);
- cria `/var/lib/nitegr` (banco/uploads) e `/var/backups-nitegr` (espelho);
- gera `/opt/nitegr/.env` com HTTPS e backups;
- cria o serviço `nitegr` com `Restart=always`;
- libera as portas no ufw.

Acompanhe:

```bash
sudo systemctl status nitegr
sudo journalctl -u nitegr -f
```

## 4. Acessar

- **Navegador:** `https://IP_DA_VM:3443` → aceite o aviso do certificado autoassinado uma vez.
- **App Electron:** use `http://IP_DA_VM:3000` como endereço do servidor na tela de conexão.

> Use HTTP no Electron de propósito: o certificado autoassinado do navegador faria o Electron recusar a página. O código do Electron já trata `http://IP` como origem segura para microfone/tela.

Se você tiver um domínio, o ideal é apontar o DNS para a VM e colocar um Caddy na frente (certificado Let's Encrypt grátis). Aí o Electron usa `https://seu-dominio` e some o aviso.

## 5. Voz fora da LAN (opcional, mas recomendado)

Na VM:

```bash
sudo bash /opt/nitegr/deploy/oracle/coturn.sh "TROQUE_ESTE_SEGREDO"
```

O script instala o coturn, abre as portas e mostra as duas linhas que precisam ir para `/opt/nitegr/.env`:

```bash
NITEGR_TURN_URLS=turn:IP_DA_VM:3478?transport=udp,turn:IP_DA_VM:3478?transport=tcp
NITEGR_TURN_SECRET=TROQUE_ESTE_SEGREDO
```

Depois:

```bash
sudo systemctl restart nitegr
curl -k https://IP_DA_VM:3443/api/health
# deve mostrar "https":true e "turn":true
```

Não esqueça de liberar 3478 e 49152-65535 também no Oracle (passo 2).

## 6. Backup e restauração

O servidor já faz backup a cada 2 h, mantém 48 cópias e grava o espelho em `/var/backups-nitegr`.

```bash
sudo -u nitegr env NITEGR_DADOS=/var/lib/nitegr \
  node /opt/nitegr/scripts/banco.js --backup

sudo -u nitegr env NITEGR_DADOS=/var/lib/nitegr \
  node /opt/nitegr/scripts/banco.js --verificar
```

Se o banco corromper, o servidor restaura sozinho na próxima inicialização — inclusive pelo espelho.

Para trazer os dados de outro servidor, use Restaurar backup no Painel ADM > Plataforma, ou na tela de entrada enquanto não houver contas.

## 7. Atualizar o app depois

No seu PC, copie os arquivos novos e rode na VM:

```bash
sudo bash /opt/nitegr/deploy/oracle/atualizar.sh /home/ubuntu/nitegr
```

Ele sincroniza os arquivos (sem apagar `.env`, banco ou uploads), reinstala dependências e reinicia o serviço.

## Cuidados

- Troque a senha das contas e ative 2FA em Configurações → Segurança.
- Os IDs `1,2,3` são administradores por padrão. Mude com `ADMIN_IDS` no `.env` se quiser.
- Free tier não tem SLA. Os backups são o que protegem seus dados — guarde uma cópia fora da VM se der.
- Nunca abra porta de banco de dados; só 3000/3443/3478.
