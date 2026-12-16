# Servizio NAS e Studio

Il servizio contiene il pannello editoriale, le bozze, i media non pubblici, gli invii e gli snapshot. Le nove pagine e gli articoli online vengono esportati in HTML e funzionano indipendentemente dal NAS. Il repository pubblico del progetto è `gatto178-studio/gattolandia-community`. La repository privata configurata per le Issue resta separata.

## Prove locali

Da `backend/` con Node 24, dopo `npm ci --ignore-scripts` sul checkout Windows UNC:

```powershell
node --test tests/integration.test.mjs
py -m unittest discover -s tests -p test_snapshot.py

$env:GATTO_PORT = "28780"
$env:GATTO_LOCAL_DATA = "data/community-second-verified"
node src/server.mjs --local
```

I primi due comandi esercitano SQLite, le risposte degli adapter simulati e il validatore dell’archivio usato dal runner. I test generano `data/community-verifications/snapshot-fixture.zip` e un archivio volutamente invalido. Sono file fittizi ignorati da Git. In questo profilo il processo non usa credenziali reali o API remote. Il database locale del server si trova in `data/community-second-verified` e lo Studio è su [127.0.0.1:28780/admin/](http://127.0.0.1:28780/admin/).

Per ripetere la verifica UI con Python Playwright, installa la libreria nell’ambiente di test. Usa un Chromium già disponibile impostando `GATTO_BROWSER`. Con il servizio simulato in esecuzione:

```powershell
$env:GATTO_BROWSER = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe'
py tests/ui.py
```

Gli screenshot sono in `tests/screenshots/`. Per la prova con NAS spento, ferma il processo API, estrai lo snapshot fittizio in una nuova directory e avvia il server statico. In un secondo terminale esegui il test offline.

```powershell
$env:GATTO_EXPORT = 'data/community-offline'
node scripts/local-site.mjs extract data/community-verifications/snapshot-fixture.zip
$env:GATTO_PREVIEW_PORT = "8800"
node scripts/local-site.mjs serve
# In un secondo terminale, con GATTO_BROWSER impostata come sopra
py tests/ui.py --offline
```

Su Linux o in container, il lockfile si installa con `npm ci`. L’immagine Docker installa le dipendenze Node per quella piattaforma. `sharp` usa il binario precompilato disponibile anche su Windows; `--ignore-scripts` evita il passaggio a `cmd.exe` che non supporta la directory UNC.

## Avvio o aggiornamento sul Synology

Dalla root del checkout pubblico sul NAS, dopo aver preparato **la copia locale** di config ed ambiente come indicato sotto, usa sempre lo stesso nome di progetto. Prima di aggiornare un volume con dati, ferma il servizio e verifica un backup completo seguendo **Dati e operatività**. Prepara il backup in una destinazione diversa dal volume, verifica che l’archivio sia leggibile e prova il ripristino in un volume isolato prima di migrare quello operativo.

```sh
export GATTO_REVISION="$(git rev-parse HEAD)"
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml config --quiet
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml up -d --build nas
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml ps
container="$(docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml ps -q nas)"
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.State.Health.Status}}' "$container"
```

Dopo aver configurato il tunnel, verifica `https://api-gattolandia.gattogamer178.it/healthz` con `ok: true` e `simulated: false`, il redirect da `/admin/` al login e l’assenza di login simulati. Per ripristinare, ferma i container, usa l’immagine della revisione compatibile con il backup ed esegui il ripristino in un volume vuoto dedicato. Non riattivare invii o annunci prima della riconciliazione descritta sotto.

## Configurazione dei servizi

1. **NAS.** Usa il volume Docker su disco locale al NAS, mai un database SQLite su SMB/NFS. Avvia un’unica istanza del servizio e usa il suo utente senza privilegi. Copia `config.example.yml` in `config.yml` e `.env.example` in `.env` sul NAS con accesso limitato. Genera `GATTO_SECRET` con almeno 32 byte casuali esadecimali. Mantieni tutte le integrazioni su `false` durante la predisposizione.
2. **Accesso Studio.** Registra in futuro una app OAuth Discord con redirect `https://api-gattolandia.gattogamer178.it/auth/discord/callback` e scope `identify`. Configura client ID e secret in ambiente. Metti l’ID owner fra virgolette in YAML. Gli eventuali editor legacy vengono importati solo per ID sconosciuti al DB; le righe revocate impediscono che il YAML riattivi il ruolo. Il servizio rivalida i grant dal DB a ogni richiesta protetta. Gli editor approvati si amministrano da Accessi Studio. Gli editor possono creare, salvare e ripristinare bozze, mentre solo l’owner può confermare un export.
3. **Moduli.** Conferma titolare e modalità per esercitare i diritti, periodi sul NAS, copie di backup, conservazione su Discord e GitHub e gestione degli esiti in sospeso. Pubblica l’informativa aggiornata. Compila `privacy.controller`, `retentionDays` (1–365), `retentionNotice` e porta `confirmed` a `true` solo dopo la verifica. Il contatto privacy scelto è [gatto_gamer178](https://discord.com/users/855094337985314817). Verifica permessi effettivi nei due canali Discord riservati e distinti, compreso lo storico per il bot. Configura ID server, canali e destinatario DM. Il token GitHub per i suggerimenti deve essere limitato a **Issues: write** nella sola repo privata configurata. Verifica che il token veda la repo come privata. Attiva `forms` solo dopo questi passaggi.
4. **GitHub Pages.** Quando saranno autorizzate le modifiche remote, imposta la sorgente su GitHub Actions e configura l’ambiente `github-pages`. Mantieni `pages-snapshot.yml` sul ref configurato. Solo per la prima installazione, il workflow può generare la vetrina vuota con `bootstrap=true` e revisione vuota. Non usare questa opzione dopo aver pubblicato articoli: sostituirebbe il Diario con lo stato vuoto. L’export iniziale usa canonical e sitemap dell’URL fornito da Pages. Configura il dominio definitivo prima di attivare gli snapshot NAS, che usano quel dominio. La credenziale NAS per il dispatch ha solo **Actions: write** nella repo pubblica ed è distinta da quella delle Issues. Genera due segreti esadecimali indipendenti di almeno 32 byte, `PAGES_DOWNLOAD_TOKEN` e `PAGES_REPORT_TOKEN`, e configura i corrispondenti secret nel runner. Il job che fa deploy ha `pages: write` e `id-token: write`. Lo snapshot è letto dal solo host API fisso con digest SHA-256 e viene estratto in un percorso nuovo con una allowlist. Nessuna credenziale ha bisogno di scrivere commit. [GitHub, workflow personalizzati per Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
5. **DNS e Tunnel.** Solo in futuro e con autorizzazione, collega `gattolandia.gattogamer178.it` a Pages e associa `api-gattolandia.gattogamer178.it` al Tunnel con origine `http://nas:8780`. La Compose non pubblica porte. Il profilo `tunnel` usa il token gestito dal provider. Imposta `trustTunnel: true` solo quando raggiungere l’origine è possibile esclusivamente attraverso la rete privata del connettore, perché il servizio usa l’IP inoltrato da Cloudflare per la limitazione. Verifica TLS, restrizione dell’accesso agli endpoint interni ai token previsti, origini CORS e assenza di cache del pannello prima di attivare i servizi. [Cloudflare, configurazione dei tunnel](https://developers.cloudflare.com/tunnel/get-started/)

Controllo sintattico Compose eseguibile senza un NAS o file reali, dalla root:

```powershell
docker compose --env-file backend/.env.example -f backend/compose.yml config --no-env-resolution --quiet
```

## Iscrizioni e annunci

- Il profilo di prova ha due accessi separati: Studio e iscritti. Nel secondo puoi simulare un DM ricevibile e uno bloccato. Dopo aver selezionato il consenso, apri il collegamento del DM simulato e conferma. Un DM accettato da Discord non dimostra la ricezione, che è registrata solo con la conferma.
- Prima di abilitare in futuro `integrations.newsletter`, conferma titolare e tempi di conservazione, compila `privacy.noticeRetentionDays`, abilita OAuth con scope `identify`, configura il token bot e verifica con Discord le condizioni di recapito. L’iscrizione non richiede un invito e il bot può comunque ricevere un rifiuto a seconda delle impostazioni Discord o della relazione con il destinatario.
- Il NAS conserva l’ID Discord, lo stato e le date di consenso/conferma/revoca (o il relativo cambio di stato), riferimenti opachi per le azioni via DM, gli annunci e gli esiti per destinatario. I link monouso non espongono l’ID Discord e una richiesta GET non cambia lo stato. I ruoli Editor hanno data, owner che ha agito, ID, nome interno facoltativo e firma pubblica facoltativa. Il nome interno e gli ID non entrano nell’export.
- La pulizia rimuove gli esiti conclusi e le iscrizioni inattive oltre il tempo configurato, conservando la prova di consenso finché l’iscrizione è attiva. Definisci separatamente la conservazione dell’audit dei ruoli e delle copie di backup. Escludi dai log del proxy gli URL con token di conferma e disiscrizione. L’owner vede gli esiti aggregati degli annunci. L’ID dell’operazione e l’esito bastano per riconciliare il retry; i testi e i token non sono stampati nei log. La disiscrizione ferma i job in coda, ma non può richiamare una richiesta già partita verso Discord.
- Per mandare un annuncio usa **Annunci → Salva → Manda prova a me → Anteprima invio**. Controlla il testo e il numero degli iscritti, quindi conferma esplicitamente. Il pulsante di pubblicazione del Diario non accoda annunci.

## Dati e operatività

- I moduli confermano l’acquisizione sul NAS con un riferimento, prima della consegna. L’invio è limitato per origine, indirizzo derivato e finestra temporale. Il server valida i campi, usa un controllo temporale firmato associato al client e limita i duplicati dello stesso payload a una finestra di 24 ore. Gli username della candidatura raggiungono il canale riservato. Il DM contiene solo il riferimento e il link. Il suggerimento usa una Issue separata e il canale dedicato.
- I tre tipi di esito remoto sono persistenti. Un errore esplicitamente temporaneo usa backoff, mentre dopo un esito ambiguo la coda cerca il riferimento remoto. Se non riesce a stabilire l’esito di una scrittura, passa a `review` dopo i tentativi di verifica. L’operatore controlla il canale o la Issue prima di riaccodare la singola consegna. Non riaccodare alla cieca un record con esito ambiguo. Per il runner, un dispatch ambiguo resta in riconciliazione per evitare un secondo deploy. Controlla il titolo del run e l’ID di revisione su GitHub.
- Le sessioni OAuth durano al massimo otto ore. Le compila il server usando cookie `HttpOnly`, `SameSite=Lax` e `Secure` in produzione. I token OAuth non sono memorizzati nel browser o nel database. L’upload accetta 6 MiB, 16 megapixel e 5.000 px per lato al massimo, nei soli formati JPEG, PNG e WebP statici. La copia pubblica viene ricodificata in WebP fino a 1.680 px, senza metadati.
- La raccolta raccoglie solo i campi indicati nell’informativa. Sul NAS la pulizia è automatica per gli invii oltre il periodo configurato con consegne concluse. I casi `review` e gli invii ancora in elaborazione vanno gestiti dall’operatore entro il periodo concordato. La conservazione presso i servizi di destinazione e nei backup va configurata separatamente. La cronologia delle bozze e i loro media non pubblicati risiedono sul volume privato e vanno gestiti come copia editoriale.
- Per un backup coerente, ferma il servizio NAS, aspetta che sia arrestato e salva l’intero volume privato come insieme, comprendendo SQLite, eventuale WAL, media e snapshot. Cifra e limita l’accesso al backup. Per ripristinare, ferma l’istanza, ripristina in un volume vuoto con proprietario e permessi coerenti e avvia una sola istanza. Verifica salute, archivio, revisioni e coerenza dei file. Prima di riattivare invii su un backup precedente, confronta i riferimenti con gli esiti effettivi presso i destinatari per evitare doppie consegne.
- Lo stato **Online** arriva solo dopo un esito positivo del deploy di quella revisione. Il runner riceve esclusivamente l’ID e legge lo ZIP immutabile dal NAS. Lo snapshot include tutto il Diario online e le sole immagini pubbliche ricodificate. Se la generazione o il deploy fallisce, l’ultima release confermata resta il riferimento. Le copie di prova appartengono al profilo locale e gli endpoint del workflow sono disabilitati in quel profilo.
