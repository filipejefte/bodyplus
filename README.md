# Body+

Meus treinos, o meu peso e o que eu como, num lugar só. Os treinos (corrida, bike, musculação,
yoga, natação, o que for) ficam cada um na sua data e vão para o calendário do
Garmin Connect pela extensão do Body+ ou por um script colado na aba do
navegador já logada. Sem login pelo script, sem bloqueio 429.

É uma página estática (`index.html` + `web/`). Tudo roda no navegador: as
edições ficam guardadas nele (e na nuvem, se você ligar).

## Abrir

```powershell
py -m http.server 8000
```

e abra http://localhost:8000. (Aberta direto do disco, a página funciona, mas
não lê `data/treinos.xlsx` nem o catálogo de exercícios do Garmin.)

Na primeira abertura pelo `localhost` ela carrega `data/treinos.xlsx`. Se você
já usava a versão Time Híbrido neste navegador, as edições guardadas são
migradas sozinhas (as datas ficam as mesmas).

Também dá para usar pelo GitHub Pages: https://filipejefte.github.io/bodyplus/.
Lá quem abre pela primeira vez não vê os seus treinos: começa com um exemplo
(3 corridas — leve, tiros e longa — e um ABC de musculação, a partir do dia em
que abriu), e o menu não oferece recarregar `data/treinos.xlsx`. Cada endereço guarda as edições à parte, no
navegador: para levar os treinos do `localhost` para o Pages, use **Baixar
planilha** num e **Importar → Substituir tudo** no outro.

## Usar

- **Semanas** ou **Calendário**, no alto: a lista por semana ou o mês
  inteiro. No calendário cada treino aparece com o perfil dele; clique num dia
  para ver os cartões dele embaixo (no celular, toque no dia), e no **+** de um
  dia para criar um treino nele. A escolha fica guardada.
- **+ Novo treino** (no topo ou o **+ treino** de cada semana): escolha a
  modalidade e a data, e edite na gaveta que abre.
  - **Cardio** (corrida, bike, caminhada, trilha, natação, cardio, HIIT, yoga,
    pilates, mobilidade, outro): intervalado, contínuo, distância ou prova
    (corrida), com aquecimento/desaquecimento e alvo por zona de FC
    (ou *sem alvo*).
  - **Musculação**: exercícios, blocos (mesmo bloco = bi-set), séries, reps,
    descanso; cada exercício precisa de um par no catálogo do Garmin
    (clique no chip ⚠ *escolher*).
- **Duplicar** copia o treino para a semana seguinte; **Excluir** tira da página
  (no Garmin ele continua — para tirar de lá, use **Apagar do Garmin**).
- **Importar**: PDF do plano do Time Híbrido ou uma planilha `.xlsx`.
  - Plano por semanas: escolha a segunda-feira da semana 1 e o dia de cada
    treino de musculação — cada treino ganha a sua data.
  - **Adicionar aos meus treinos** soma ao que já está aqui;
    **Substituir tudo** troca (é como abrir de volta uma planilha baixada).
  - Prefixo nos nomes (ex.: `3K`) separa dois planos com os mesmos nomes.
  - Outro tipo de PDF ainda não é lido — só o do Time Híbrido.
- Menu **⋯**: **Baixar planilha** (salva tudo em `.xlsx`; substitua
  `data/treinos.xlsx` por ela para guardar no projeto e editar em massa no
  Excel), recarregar `data/treinos.xlsx`, descartar edições e começar do zero.
- Menu **⋯ → Salvar na nuvem**: o mesmo plano no PC e no celular, salvo
  sozinho (veja **Nuvem**, abaixo).
- **Apoiar**, no topo da página: o Pix de apoio, de qualquer valor.
- **Assistente**: o botão redondo no canto inferior direito.
- No painel de envio, calendário, "se já existe" e "só simular" ficam em
  **Opções**; limpar o calendário ou "Meus treinos" inteiros fica em **Limpar o
  Garmin inteiro**.

### Peso

**Peso**, no alto da página (ou `#peso` no endereço): digite o peso do dia e
salve. Uma pesagem por dia; salvar de novo no mesmo dia troca o valor.

- **Tendência** é o número grande: uma média que dá mais valor às pesagens
  recentes, para o sobe e desce de água e comida não enganar. O gráfico mostra
  só pesagens que existiram, e a linha se interrompe quando você passa mais de
  três semanas sem pesar.
- **Ritmo** é quanto o peso anda por semana, pelas últimas quatro. Precisa de
  pelo menos 4 pesagens, com 10 dias entre a primeira e a última.
- **Meta**: o quanto falta é contado a partir da tendência.
- **Importar CSV** traz o histórico de outro aplicativo: um arquivo com as
  colunas `data` (AAAA-MM-DD ou DD/MM/AAAA) e `peso` (kg). Dia que já tem
  pesagem aqui fica como está. **Baixar CSV** faz o caminho de volta.

As pesagens ficam no banco de dados do navegador (IndexedDB), separadas do
plano de treinos: **Começar do zero** e **Substituir tudo** não mexem nelas.

#### Pesagem automática (iPhone)

Para qualquer balança que grave o peso no app **Saúde**. Com a nuvem ligada, abra
**Peso → Pesagem automática → Configurar**, ligue e siga os passos da janela: uma
automação do app Atalhos roda quando você sai do app da balança, lê a última
pesagem e manda para o Body+, que a mostra na próxima vez que abrir.

- O **endereço** da janela é só seu: quem tiver ele consegue mandar pesos e ler os
  dos últimos 30 dias. Ele não abre os treinos nem o resto da nuvem.
- O peso passa **aberto** pelo Worker quando chega (o atalho não cifra) e quando
  a página busca. No KV ele fica cifrado, e tudo se apaga 30 dias depois do
  último peso novo.
- O que você digita ou apaga aqui vale mais do que o peso do iPhone naquele dia,
  e o que já tinha importado também. Entre duas pesagens da balança no mesmo dia,
  vale a última.
- **Trocou o código da nuvem?** O endereço muda junto: ligue de novo e troque o
  endereço no atalho. Ao desligar, apague também a automação no iPhone.
- Precisa do Worker com a rota `/peso`: rode `npx wrangler deploy` na pasta
  `worker/` **antes** de publicar a página.

### Nutrição

**Nutrição**, no alto da página (ou `#nutricao` no endereço): o diário do que você
comeu, por refeição, contra a sua meta de calorias, proteínas, carboidratos e
gorduras.

- **+ Adicionar** abre a busca. Os alimentos vêm da **TACO** (Unicamp), completada
  com alguns do **USDA** que ela não tem (leite, iogurte grego, whey, quinoa, macarrão cozido).
  Toque no nome para escolher a quantidade, em gramas ou em medida caseira, ou no
  **+** para repetir a última quantidade direto.
- **Descrever refeição** (o botão no canto de baixo, ou dentro de + Adicionar):
  escreva "almocei 3 colheres de arroz, uma concha de feijão e um bife" ou use uma
  foto do prato. O Body+ monta a lista, você confere, ajusta na linha ou por texto
  ("o arroz foi 200 g, tira o tomate") e só então adiciona. As calorias vêm da
  tabela e dos seus alimentos; o que não está lá entra marcado como estimativa da
  IA. Também entende as refeições salvas pelo nome ("a marmita com 50 g a mais de
  arroz"). **Pela foto, a quantidade é um palpite**: errar um terço é comum, prato
  cheio costuma sair com menos do que tem, e óleo e molho não aparecem. O texto, a
  foto, os seus alimentos, as refeições salvas e a última quantidade que você
  registrou de cada alimento nos últimos 90 dias vão para o Gemini, do Google, que
  pode usá-los para melhorar os produtos dele, com revisão por pessoas. O Body+ não
  guarda a foto.
- **Recentes** traz primeiro o que você costuma comer naquela refeição.
- **Refeições**: monte uma vez no diário e use **⋯ → Salvar como refeição**.
  Depois ela entra inteira com um toque. **⋯ → Copiar de outro dia** também repete.
- **Buscar industrializados** procura no [Open Food Facts](https://br.openfoodfacts.org).
  Só acontece quando você toca no botão; o texto da busca e o código do produto
  que você abrir vão para lá. As fichas são preenchidas por voluntários: confira com o rótulo na primeira vez.
- **Ler código** abre a câmera e procura o produto pelo código de barras. Também
  serve uma foto, ou o número digitado (até no campo de busca). A imagem é lida
  no aparelho; só o número vai para o Open Food Facts. Se ele não conhecer o
  produto, abre o formulário do rótulo já com o código: preencha uma vez e, na
  próxima leitura, o alimento aparece na hora, até sem internet. Etiqueta de
  balança e código da própria loja não servem.
- **Criar alimento** pede os valores do rótulo e o tamanho da porção. **Preencher
  com uma foto da tabela** lê os números para você: confira antes de salvar,
  começando pelos marcados com "confira". A foto é reduzida no aparelho e vai
  para o Gemini, do Google, que pode usá-la para melhorar os produtos dele, com
  revisão por pessoas. O Body+ não a guarda.
  **Adição rápida** registra só os números.
- **Metas e refeições**: digite a sua meta, ou calcule uma sugestão pela sua
  altura, idade, peso e rotina. A meta vale do dia em diante; os dias que já
  passaram ficam com a que tinham. É uma estimativa para adultos e não substitui
  nutricionista.
- **Valor desconhecido não vira zero.** Se um alimento não diz a fibra, o total
  aparece como "ou mais" e diz quantos itens não têm o dado.
- Cada item guarda uma cópia dos valores: corrigir um alimento não muda os dias
  que já passaram.

O diário fica no mesmo banco das pesagens e vai para a nuvem junto com elas.

### Instalar no celular

O Body+ abre em tela cheia, com ícone, e funciona sem internet depois da
primeira visita.

- **iPhone** (Safari): Compartilhar → **Adicionar à Tela de Início**. O app
  instalado não enxerga os dados do Safari: na primeira vez, abra **⋯ → Salvar
  na nuvem** nele e cole o seu código.
- **Android** (Chrome): menu **⋮** → **Instalar app**.

### Assistente (IA)

**Assistente**, o botão no canto de baixo, abre um chat: escreva o que quer ("monte 4 semanas de
corrida para 5 km", "passa o treino de pernas para segunda que vem", "troca o
supino por flexão") e ele propõe as mudanças. Nada muda até você clicar em
**Aplicar**, e dá para **Desfazer** em seguida.

- Usa o Gemini, do Google, com uma chave só para todo mundo: ninguém precisa
  configurar nada. Para responder, os treinos desta semana em diante vão para o
  Gemini.
- A chave fica num Cloudflare Worker do projeto (pasta `worker/`), nunca na
  página. O assistente só atende o GitHub Pages e o `localhost:8000`, limita 6
  perguntas por minuto por pessoa e não guarda as conversas.
- A cota gratuita do Gemini é dividida entre todos. Quando a do dia acaba, o
  Worker passa para o próximo modelo da lista (`MODELOS` no
  `worker/wrangler.toml`); quando todos acabam, o painel avisa e volta no dia
  seguinte. Use uma chave de projeto **sem cobrança ligada**: no pior caso a
  cota acaba, mas nunca há conta para pagar.
- As datas: o modelo diz "semana que vem, segunda" e o Body+ faz a conta.
  Confira a lista de mudanças antes de aplicar.

**Publicar o Worker** (uma vez):

1. Crie a chave em https://aistudio.google.com/apikey, num projeto sem
   cobrança.
2. Crie uma conta gratuita em https://dash.cloudflare.com/sign-up.
3. No terminal, na pasta do projeto:

   ```powershell
   cd worker
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put GEMINI_API_KEY
   ```

   O `login` abre o navegador para autorizar. No primeiro `deploy`, ele pede
   um nome para o seu subdomínio `workers.dev` e mostra o endereço do Worker
   (`https://bodyplus-ia.<subdomínio>.workers.dev`). O `secret put` pede a
   chave: cole e aperte Enter (ela fica só no Cloudflare).
4. Coloque esse endereço em `WORKER`, no fim de `web/app.js` (assistente e
   nuvem usam o mesmo), e envie ao GitHub.

Se o `deploy` recusar os blocos `[[ratelimits]]` do `wrangler.toml`, apague-os e
rode de novo: o Worker funciona sem eles (só sem o limite por pessoa).
As fotos do rótulo (rota `/rotulo`) e do prato (`/comida`) usam a mesma chave: 4
por minuto por pessoa e 150 por dia no total (`TETO_DO_DIA` em `worker/rotulo.js`).
Refeição só por texto conta no limite de 6 por minuto do assistente. Mudou o
Worker? Rode `npx wrangler deploy` **antes** de publicar a página.
Conferência do Worker: `node worker/teste.mjs`.

### Nuvem (PC e celular)

Sem a nuvem, o plano fica só no navegador onde você abriu o Body+: limpar os
dados do navegador apaga, e o celular tem outro plano. Com ela:

1. Menu **⋯ → Salvar na nuvem → Ativar neste aparelho**. A partir daí cada
   mudança é salva sozinha (o topo mostra **Salvo na nuvem**).
2. No outro aparelho, abra o **link** da mesma janela (mande para você mesmo
   pelo WhatsApp ou e-mail) — ou cole o **código** em "Já ativou em outro
   aparelho?". Os dois passam a usar o mesmo plano.

- **Privado de verdade**: o plano sai do aparelho comprimido e **cifrado**
  (AES-GCM) com uma chave tirada do seu código. O Worker e o Cloudflare só
  guardam um bloco ilegível, sob um hash do código. Nem quem mantém o Body+ lê.
- **Guarde o código**: sem ele não há como recuperar o plano. E quem tiver o
  link ou o código abre e muda os seus treinos — mande só para você.
- **Sem internet** o topo avisa "salvo só aqui" e as mudanças sobem sozinhas
  quando a conexão volta.
- **Dois aparelhos mudaram ao mesmo tempo**: nos treinos, o Body+ pergunta
  qual versão manter. Nada é sobrescrito calado.
- **As pesagens e o diário de nutrição** vão num bloco separado, também cifrado, e se juntam uma a uma
  sem perguntar: vale a alteração mais nova de cada dia, e o que foi apagado
  num aparelho some no outro. Abrir um código num aparelho que já tem pesagens
  soma as duas listas.
- **Voltar atrás**: quando o plano da nuvem substitui o do aparelho (ao abrir
  um código num aparelho que já tinha treinos, ou ao escolher "Usar a da
  nuvem"), o anterior fica guardado por 7 dias. A janela **Salvar na nuvem**
  mostra **Voltar para ele**.
- **Desligar neste aparelho** para de sincronizar só ali; **Apagar da nuvem**
  tira o plano do Worker (os aparelhos continuam com a cópia deles).

**Publicar a nuvem** (uma vez, depois do Worker do assistente):

```powershell
cd worker
npx wrangler kv namespace create PLANOS
```

Copie o `id` que ele mostra para `[[kv_namespaces]]` no `worker/wrangler.toml`
e rode `npx wrangler deploy`. O plano gratuito do Cloudflare (1 GB e mil
gravações por dia) sobra para algumas pessoas: a página junta as edições e
salva no máximo a cada poucos segundos.

O traço embaixo de cada cartão é o **perfil do treino**: largura = tempo,
altura e cor = zona de FC (cinza sem alvo, azul Z2, verde Z3, laranja Z4,
vermelho Z5; violeta = exercício/esforço sem zona).

### Nomes

O Garmin é consultado pelo nome, então cada treino precisa de um nome único:

| Origem | Nome automático |
|--------|-----------------|
| seu | `25/11 · Contínuo 30 min`, `25/11 · Bike intervalado 4:2`, `26/11 · Pernas` |
| plano importado | `S01 · Intervalado 1:1`, `S01 A · Peito/Ombro/Tríceps` |
| com prefixo | `3K S01 · Intervalado 1:1` |

Ou escreva um nome seu no campo *Nome no Garmin*. Mudou o nome (ou a data, num
treino seu) depois de enviar? No próximo envio o treino antigo é substituído.

## Enviar ao Garmin

Nada de senha nem login: o envio usa a sua sessão já aberta no Garmin Connect,
no mesmo navegador. Há dois jeitos.

### Com a extensão (um clique)

Instale uma vez, no Opera, Chrome ou Edge:

1. Abra a página de extensões (`opera://extensions`, `chrome://extensions` ou
   `edge://extensions`) e ligue o **Modo de desenvolvedor**.
2. Clique no botão de carregar extensão descompactada (*Load unpacked*; no
   Chrome em português, **Carregar sem compactação**) e escolha a pasta
   `extensao/` deste projeto.
3. Recarregue o Body+.

Depois disso, selecione os treinos (o padrão é "de hoje em diante") e clique
em **Enviar ao Garmin**. Uma aba nova abre no calendário do Garmin e o painel
no canto mostra o progresso e, no fim, confere se tudo ficou certo. Se pedir
login, entre na conta: o envio começa quando a aba voltar ao calendário.

A extensão só entra em `localhost:8000`, `127.0.0.1:8000`, no GitHub Pages do
projeto e no `connect.garmin.com`. Mudou algum arquivo de `extensao/`? Clique
em **recarregar** nela, na página de extensões, e depois recarregue o Body+. Se
esquecer, o Body+ avisa que a extensão está desatualizada e não envia nada (a
versão antiga faria outra coisa: por exemplo, enviaria em vez de apagar).

**Calorias dos treinos feitos.** Com a meta de nutrição acompanhando o treino,
o botão **Buscar treinos no Garmin** (em Nutrição) lê as atividades dos últimos
14 dias numa aba ao lado, que se fecha sozinha. É só leitura. Entra na meta o
gasto acima do repouso (`calories` menos `bmrCalories`), no lugar do que o plano
previa. Pela nuvem do Body+, o resultado chega ao celular.

### Sem a extensão (script de colar)

1. Selecione os treinos e clique em **Gerar script** → **Copiar script**.
2. Abra https://connect.garmin.com/app/calendar já logado.
3. `F12` → aba **Console** → cole → `Enter`. Se o navegador bloquear a
   colagem, digite `allow pasting` e cole de novo.
4. Quando o painel no canto pedir, clique na seta ‹ › do mês (ou em **Ano**):
   é assim que o script pega o token da sua sessão.

Nos dois jeitos dá para enviar de novo: o que já foi feito é pulado. Se a
sessão cair, entre na conta de novo e repita o envio.

### Apagar do Garmin

**Apagar do Garmin** (logo abaixo do envio) tira do Garmin os treinos
selecionados: some de "Meus treinos" e do calendário. Funciona com a extensão
ou pelo script, e respeita o *Só simular*.

- Procura pelo nome do treino (e pelos nomes antigos, se você o renomeou).
  Nada além dos selecionados é tocado.
- O painel no Garmin mostra quantos vai apagar e pede **Apagar** antes de
  começar. Não dá para desfazer; para trazer de volta, envie de novo.
- Treino com o mesmo nome mas outro conteúdo no Garmin (e que você não editou
  aqui) fica de fora, como no envio: provavelmente é de outro plano.

### Limpar o Garmin inteiro

No fim do painel de envio, **Limpar o Garmin inteiro** age sobre tudo da conta,
não só os selecionados (inclusive o que não veio do Body+). Os dois pedem
confirmação no painel do Garmin e respeitam o *Só simular*.

- **Calendário**: tira todos os treinos das datas, do ano passado até o ano que
  vem. Os treinos continuam em "Meus treinos". A lista do que saiu fica no
  Console da aba do Garmin. Para recolocar os do Body+ nas datas, envie de novo
  com "Colocar na data daqui".
- **Meus treinos**: apaga todos os treinos da biblioteca (e, com eles, as
  datas). Antes de apagar qualquer um, baixa uma cópia de todos em
  `garmin-meus-treinos-AAAA-MM-DD.json`; se não conseguir ler algum, para sem
  apagar nada. Os do Body+ voltam se você enviar de novo.

Depois de apagar ou limpar, recarregue a página do Garmin (F5): o calendário
aberto não se atualiza sozinho.

Para limpar só esta página (sem mexer no Garmin), use **⋯ → Começar do zero**.

| Opção | O que faz |
|-------|-----------|
| Colocar na data daqui (padrão) | Agenda ou move os selecionados para a data mostrada na página. |
| Manter as datas que já estão no Garmin | Agenda só o que ainda não está no calendário; o que você moveu à mão no Garmin fica onde está. |
| Não mexer no calendário | Só cria/atualiza em "Meus treinos". |
| Se já existe: pular / substituir | Treino com o mesmo nome é reaproveitado ou recriado. Novos e editados aqui são substituídos quando estão diferentes do Garmin. |
| Só simular | Lista no Console o que faria, sem gravar nada. |

Treino com o mesmo nome mas outro conteúdo no Garmin (e que você não editou
aqui) não é tocado: o script pergunta se continua só com os outros.

## Zonas de FC

O relógio segue as zonas da sua conta. Para bater com os treinos, configure por
% da FCmáx (Garmin Connect → Configurações → Frequência cardíaca → Zonas):
Z1 50–59% · Z2 60–69% · Z3 70–79% · Z4 80–89% · Z5 90–95%.

## Por dentro

```
index.html            página
web/app.js            interface: semanas, editor, novo treino, importar, envio, Pix
web/assistente.js     chat do assistente: propõe mudanças, você aplica ou desfaz
web/registros.js      peso e nutrição: um registro por item no IndexedDB, com junção entre aparelhos
web/peso.js           tela de peso: tendência, ritmo, gráfico, CSV
web/alimentos.js      contas da nutrição, busca na tabela e no Open Food Facts
web/nutricao.js       tela do diário: refeições, metas, meus alimentos, código de barras, foto do rótulo e refeição descrita
web/gasto.js          quanto o treino do dia soma na meta: previsto pelo plano ou lido do Garmin
web/camera.js         câmera: lê o código de barras e reduz a foto do rótulo
web/lib/              leitor de código de barras (zxing-wasm 3.1.9, com as licenças)
web/nuvem.js          nuvem: código → id + chave, plano e registros cifrados no Worker, conflitos
manifest.webmanifest  nome e ícones do app instalado
sw.js                 abre sem internet (a rede sempre vem primeiro)
worker/index.js       Cloudflare Worker: chave do Gemini e planos cifrados (KV) — node worker/teste.mjs
worker/peso.js        caixa de entrada da pesagem automática (atalho do iPhone)
worker/gemini.js      regra de assunto, conversão do chat e a pergunta aos modelos do Gemini
worker/rotulo.js      foto da tabela nutricional → valores conferidos
worker/comida.js      refeição por texto ou foto → alimentos da lista e quantidades, conferidos
web/builder.js        linhas da planilha → JSON do Garmin (nomes, passos, datas do plano)
web/pdf-plano.js      leitura do PDF do Time Híbrido (pdf.js, no navegador)
web/depara.js         De-para padrão exercício → catálogo do Garmin
web/style.css         visual
web/teste.js          conferência do montador, do envio, da nuvem, dos registros, do peso e da nutrição: node web/teste.js
extensao/uploader.js  envio que roda na aba do Garmin (extensão e script de colar)
extensao/background.js  abre a aba do Garmin e roda o envio nela
extensao/leitor.js    leitura das atividades feitas, na aba do Garmin
extensao/ponte.js     liga a página do Body+ à extensão
extensao/garmin.js    guarda o token da sessão desde o carregamento da aba
data/treinos.xlsx     seus treinos (abas Cardio, Musculação, De-para)
data/garmin_exercises.json  catálogo de exercícios do Garmin
data/alimentos.json   tabela de alimentos, gerada por data/montar-alimentos.mjs
data/alimentos-extras.json  o que a TACO não tem e as medidas caseiras (edite aqui e gere de novo)
```

- A página não fala com o Garmin (outro domínio). O envio roda na aba do
  Garmin e usa `/gc-api/...` com os cookies da sessão + o header
  `connect-csrf-token`, capturado de uma chamada do próprio app
  (caminho validado em 12/08/2026). Os treinos vão compactados (gzip + base64).
  A extensão roda exatamente o mesmo `thEnviar` do script de colar; ela só
  pula o copiar/colar e o clique no mês.
- IDs de modalidade do Garmin: corrida 1, bike 2, outro 3, natação 4,
  musculação 5, cardio 6, yoga 7, pilates 8, HIIT 9, mobilidade 11,
  caminhada 17, trilha 18. Corrida e musculação foram validadas no Garmin; as
  outras seguem o mesmo formato — confira com *Só simular* e depois no relógio.
- De-para revisto em 25/11/2026 contra o catálogo do Garmin: a cadeira
  extensora passou para a máquina (estava a versão com elástico), o pulldown
  para o de braços estendidos (a puxada alta é o Lat Pulldown), a remada alta
  para a versão genérica e a cadeira chinesa (agachamento isométrico na parede)
  para o Wall Squat — estava como flexora. O Body+ troca esses pares sozinho no que já
  estava guardado. Treinos já enviados com eles: envie de novo com
  **Substituir pelo daqui** para atualizar no Garmin. Os pares sem equivalente
  exato no Garmin (peck deck, cadeira abdutora, rosca Arnold, afundo no Smith)
  dizem isso na observação.
- O repositório é público, então `data/treinos.xlsx` também é (qualquer um
  pode baixar o arquivo). O Pages só não o abre sozinho.
- Alimentos: TACO, 4ª edição (NEPA/Unicamp), pela transcrição
  [tabela_taco](https://github.com/marcelosanto/tabela_taco) (MIT); USDA FoodData
  Central (domínio público); medidas caseiras do IBGE (POF 2008-2009) e de um
  manual da UFSC. Os industrializados vêm do Open Food Facts, sob a
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/), e não
  são gravados no repositório.
- O envio usa a sessão de quem está logado no navegador: outras pessoas podem
  usar com a conta Garmin delas. É um caminho não oficial (a mesma comunicação
  interna do site do Garmin Connect, não uma API pública): pode quebrar se a
  Garmin mudar algo.
