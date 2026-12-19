# Discstream

Sala de compartilhamento de janela com áudio do jogo. O convite abre a sala no navegador. O aplicativo para Windows ou Linux entra na mesma sala ao colar o convite. Os participantes entram com nome, veem quem está LIVE e escolhem uma transmissão para assistir. O nome fica salvo neste dispositivo.

## Abrir uma sala local

Requisito do servidor: Node.js 24. No Windows, execute iniciar-sala.cmd e abra http://127.0.0.1:8787 no Edge ou Firefox. Em Linux, execute npm ci --omit=dev e npm start na raiz. Mantenha o servidor aberto. Entrar na página inicial gera um convite. Clique em Copiar convite depois de entrar. Um convite de localhost serve para testar no mesmo computador.

O Edge no Windows solicita a janela do jogo e áudio de janela. O Firefox recebe um aviso já na entrada com o link para abrir a sala no Edge e os downloads das duas plataformas. O navegador pode permanecer na sala e assistir. O aviso recomenda o app no Linux. O teste de captura original continua em teste-audio.html.

## Aplicativos portáteis x64

Os arquivos em downloads são servidos pelos links da sala. Extraia todo o ZIP em uma pasta. No Windows, execute Lightone Party.exe. No Linux, extraia com unzip e execute "./Lightone Party" em uma sessão gráfica com suporte a aplicativos Electron. No aplicativo, informe seu nome e cole um convite para entrar ou clique em Criar nova sala. A nova sala usa lightone.party e o convite fica disponível em Copiar convite.

Ao compartilhar, escolha a janela e o processo do jogo. No Wayland, o portal do desktop também pode solicitar a seleção da fonte. A captura de áudio inclui o processo escolhido e seus filhos. Escolha o jogo diretamente: um launcher pode ter vários programas filhos. A saída de áudio e o microfone do Discord continuam configurados como antes.

- Windows x64: a API de captura por processo requer build 20348 ou superior. Windows 11 atende esse requisito.
- Linux x64: PipeWire 0.3.65 ou posterior, utilitário ps e, no Wayland, portal de captura de tela do ambiente gráfico. A identificação depende dos metadados do processo no PipeWire. Jogos em sandbox ou com áudio em outro processo podem exigir uma seleção diferente.
- As combinações de jogos, drivers e desktops Linux precisam de validação prática. O teste já confirmado pelo usuário foi a captura de janela no Edge do Windows, com som do jogo e sem as vozes do Discord. O Firefox testado entregou uma faixa de vídeo e zero de áudio.

## Sala pública em lightone.party

Abra https://lightone.party e copie o convite depois de entrar. O mesmo link funciona no navegador e nos aplicativos portáteis. O Worker lightone-party atende o domínio e os downloads. Cada sala usa um Durable Object com WebSockets e hibernação para manter a lista de participantes. O servidor Node continua disponível para testes locais.

A mídia tenta uma conexão WebRTC direta. Para habilitar relay em redes restritivas, crie uma chave exclusiva do projeto em Realtime → TURN Server. Em Workers & Pages → lightone-party → Settings → Variables and Secrets, salve o ID e o segredo como secrets TURN_KEY_ID e TURN_KEY_API_TOKEN. A sala entrega credenciais temporárias aos clientes a cada entrada. Entre novamente para receber uma configuração atualizada.

Para republicar uma versão, gere os ZIPs em downloads e execute na raiz:

    node cloud/prepare.mjs
    npx wrangler deploy --config work/cloud/deploy.json

Os ZIPs são armazenados em partes estáticas identificadas pelo hash da versão. O Worker entrega cada arquivo completo por streaming no endereço /downloads/Lightone%20Party-{Windows,Linux}-x64.zip. O pacote recebido deve ter o SHA-256 de downloads na máquina de build.

## Atualizações automáticas

A partir da versão 0.2.0, os aplicativos portáteis de Windows e Linux x64 verificam novas versões em lightone.party. Quando há uma versão mais recente, o aplicativo baixa o ZIP em segundo plano, verifica o SHA-256 e prepara uma cópia na pasta de dados do usuário. A partir da versão 0.2.6, o aplicativo verifica a versão ao abrir. Quando encontra uma atualização, mostra o progresso do download e bloqueia o acesso à sala até que o usuário clique em Reiniciar para usar e abra a nova versão.

Antes de publicar uma nova versão do aplicativo, atualize a versão em desktop com npm version patch --prefix desktop --no-git-tag-version e gere novamente os dois ZIPs. O manifesto de atualização e os arquivos são publicados juntos.

## Gerar os pacotes

Na raiz, execute npm ci e npm ci --prefix desktop. Depois execute npm run package. O empacotamento baixa os runtimes oficiais do Electron e inclui o módulo nativo loopback-capture correspondente a cada sistema. Os ZIPs podem ser gerados no Windows ou Linux x64. São distribuições portáteis sem assinatura de código. Para abrir a versão de desenvolvimento, execute npm run desktop.

## Aceite de áudio e rede

1. Entrar com dois clientes usando o mesmo convite. Começar no Edge ou no aplicativo e clicar no LIVE no outro cliente.
2. Tocar apenas o jogo, depois apenas a voz de um amigo no Discord, depois os dois juntos. O espectador deve ouvir respectivamente o jogo, silêncio e o jogo. Repetir nos dois sistemas e verificar sincronismo entre imagem e áudio.
3. Encerrar pelo app e pelo indicador do sistema. Verificar que o selo LIVE desaparece e que uma segunda transmissão consegue iniciar.
4. Repetir entre redes distintas, incluindo o amigo com dificuldade de conexão, e confirmar o uso de TURN nas estatísticas WebRTC quando a conexão direta falhar.

Referências: [captura por processo no Windows](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/), [captura nativa Windows e PipeWire](https://github.com/WerdoxDev/loopback-capture), [áudio de tela no Firefox](https://bugzilla.mozilla.org/show_bug.cgi?id=1541425) e [relay TURN](https://webrtc.org/getting-started/turn-server).