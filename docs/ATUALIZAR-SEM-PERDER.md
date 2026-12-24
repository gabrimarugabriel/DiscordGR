# Atualizar o servidor sem perder nada

No plano grátis do Render, **toda atualização apaga o disco**. Reiniciar também apaga. Há dois jeitos de não perder
contas, mensagens e fotos:

- **Cofre (recomendado):** você configura uma vez e depois atualiza à vontade.
- **Backup à mão:** baixar um arquivo antes e restaurar depois, em toda atualização.

# Jeito 1: o cofre

O servidor guarda uma cópia de tudo em um lugar fora do Render, poucos segundos depois de cada mudança. Quando ele liga com o
disco vazio, busca tudo de volta sozinho. Serve qualquer armazenamento compatível com S3. Os passos abaixo usam o
[Backblaze B2](https://www.backblaze.com/cloud-storage), que tem uma parte grátis. Confira os limites no site deles.

1. Crie a conta no Backblaze e ative o **B2 Cloud Storage**.
2. Em **Buckets**, clique em **Create a Bucket**. Escolha um nome só seu e deixe **Private**.
3. Nesse bucket, abra **Lifecycle Settings** e escolha **Keep only the last version of the file**.
   Sem isso, as versões antigas vão ocupando espaço.
4. Copie o **Endpoint** que aparece no bucket. É parecido com `s3.us-east-005.backblazeb2.com`.
5. Em **Application Keys**, clique em **Add a New Application Key**. Escolha só esse bucket e **Read and Write**.
   A chave aparece uma vez só: deixe a página aberta até o próximo passo.
6. **Se o seu servidor já tem contas, baixe um backup agora** (Jeito 2, passo 1). Ligar o cofre reinicia o servidor, e nessa
   primeira vez o cofre ainda está vazio.
7. No painel do Render, abra o serviço, entre em **Environment** e crie as quatro variáveis:

   | Variável | O que colocar |
   |---|---|
   | `NITEGR_COFRE_ENDERECO` | `https://` e o Endpoint do passo 4 |
   | `NITEGR_COFRE_NOME` | o nome do bucket |
   | `NITEGR_COFRE_ID` | o **keyID** |
   | `NITEGR_COFRE_CHAVE` | a **applicationKey** |

8. Salve. Quando o servidor voltar, restaure o backup do passo 6, se fez um (Jeito 2, passo 3).
9. Confira em **ADM > Plataforma > Banco de dados**: deve aparecer **Cofre ligado**.

Nunca cole essas chaves em conversa, foto ou arquivo do projeto. Quem tem as chaves lê tudo o que está guardado.

Se o cofre estiver fora do ar quando o servidor ligar, ele **não abre vazio**: espera e tenta de novo. Se o servidor cair de repente,
podem faltar as mudanças dos últimos segundos.

# Jeito 2: backup à mão

São três passos: baixar, publicar, restaurar.

## 1. Baixe o backup

1. Entre com a sua conta #1.
2. Abra **ADM > Plataforma** e desça até **Banco de dados**.
3. Clique em **Baixar backup**.
4. Confira se o arquivo está na pasta de downloads. O nome começa com `nitegr-completo` e termina em `.tar`.

   **Só na primeira atualização a partir do NiteGR 4 antigo:** o arquivo começa com `nitegr-` e termina em `.db`. Ele traz
   contas, senhas, amigos, servidores e mensagens, mas não as fotos e os anexos. Dos próximos em diante vem tudo.

Faça isso logo antes de publicar. O que for escrito depois do download não volta.

No iPhone, toque em **Guardar arquivo** e escolha **Salvar em Arquivos**.

## 2. Publique a versão nova

Envie os arquivos para o GitHub do jeito de sempre. O Render percebe sozinho e publica em alguns minutos.
Não publique se o passo 1 deu erro.

## 3. Restaure

1. Abra o endereço do app assim que ele voltar.
2. Na tela de entrada vai aparecer **Este servidor está vazio**. Clique em **Restaurar backup**.
   **Não crie uma conta antes.**
3. Escolha o arquivo do passo 1.
4. Confira os números de contas e mensagens e digite a senha da conta #1. É a senha que ela tinha no dia do backup.
   Se você definiu a chave do dono no Render (`NITEGR_CHAVE_DONO`), ela também é pedida aqui.
5. Clique em **Restaurar** e depois em **Continuar**.

As outras pessoas voltam com o mesmo número e a mesma senha.

## Se algo sair diferente

**O aviso de servidor vazio não apareceu.** Alguém criou uma conta antes de você. No painel do Render, reinicie o
serviço (Manual Deploy > Restart service). O disco apaga de novo e você restaura em seguida. As contas criadas nesse
meio-tempo se perdem.

**Você já criou uma conta nova e ela é a #1.** Entre nela, vá em ADM > Plataforma > **Restaurar backup** e use a senha
dessa conta nova. Depois da restauração, só vale a senha antiga.

**A senha não é aceita.** Use a que a conta #1 tinha quando o backup foi feito. Se você só lembra dos códigos de
recuperação, siga o caminho de cima e depois use **Esqueci a senha** com um código.

**O arquivo foi recusado.** Nada foi trocado. O arquivo está incompleto ou não é um backup do NiteGR. Tente com outro.

**Algumas fotos não voltaram.** O arquivo baixado em **Baixar sem as fotos** não traz imagens nem anexos.

## Proteja a conta #1 (faça uma vez)

Com o servidor vazio, a primeira conta criada vira a dona. Para nenhum estranho chegar antes de você:

1. No painel do Render, abra o serviço e entre em **Environment**.
2. Crie a variável `NITEGR_CHAVE_DONO` com uma senha só sua (8 letras e números ou mais) e salve.

Depois disso, só quem usa essa chave como senha ao criar a conta recebe o número 1. Troque a senha da conta em seguida.
Salvar a variável reinicia o servidor, então baixe o backup antes.

## Bom costume

Baixe um backup por dia, mesmo sem atualizar nada. O Render pode reiniciar o servidor sozinho. Quando passa de 24 horas,
o app mostra um lembrete no topo da tela para você. Guarde os arquivos só com você: eles têm as conversas de todo mundo.

Para não depender disso, ligue o cofre (Jeito 1). Outro caminho é um disco que não apaga: plano pago do Render com disco, ou um servidor próprio
([deploy/oracle](../deploy/oracle/README.md)).
