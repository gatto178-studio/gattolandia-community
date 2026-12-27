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

Schema 8 aggiunge il controllo owner delle candidature e il relativo audit senza modificare le bozze o le consegne già registrate. `scripts/rollback-applications.sql` riporta il numero di schema a 7 senza eliminare le tabelle o i dati: il backend 7 le ignora e una successiva migrazione a 8 conserva impostazioni e audit.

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

Target DS920+ con architettura amd64. Serve il plugin `docker compose` (comando con lo spazio) con supporto per `bind.create_host_path`, profili e `up --wait`. Il percorso verificato su Docker Desktop usa Compose **v5.1.3** ed Engine **29.4.1**. Controlla la versione di Container Manager e il risultato di `config --quiet` sul Synology prima di avviare. La versione installata sul NAS va verificata in sede.

Dalla root di un checkout pubblico sul disco del Synology, prepara i file ignorati da Git una sola volta. Il container usa UID/GID 1000 e monta il YAML in sola lettura. Il file ambiente viene letto da Compose, fuori dall’immagine.

```sh
umask 077
cp -n backend/config.example.yml backend/config.yml
cp -n backend/.env.example backend/.env
sudo chown root:1000 backend/config.yml
sudo chmod 640 backend/config.yml
chmod 600 backend/.env
openssl rand -hex 32
```

Inserisci il valore generato in `GATTO_SECRET` dentro `backend/.env`. Tieni su `false` OAuth, moduli, dispatch Pages e newsletter nel YAML durante la prova di avvio. Il percorso del file si può sostituire con `GATTO_CONFIG_FILE` come variabile d’ambiente Compose per le fixture, e il percorso di produzione predefinito è `backend/config.yml`.

Usa sempre lo stesso nome di progetto e una sola istanza. Prima di aggiornare un volume con dati, ferma il connettore e NAS, verifica un backup su un altro disco e provalo in un volume isolato prima di migrare.

```sh
export GATTO_REVISION="$(git rev-parse HEAD)"
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml config --quiet
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml up -d --build --wait --wait-timeout 90 nas
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml ps
container="$(docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml ps -q nas)"
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.State.Health.Status}}' "$container"
```

Dopo aver configurato il tunnel, verifica `https://api-gattolandia.gattogamer178.it/healthz` con `ok: true` e `simulated: false`, il redirect da `/admin/` al login e l’assenza di login simulati. L’healthcheck Compose pretende `simulated: false`. Prima del tunnel ripeti la prova dall’interno del container:

```sh
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml exec -T nas \
  node -e "fetch('http://127.0.0.1:8780/healthz').then(r=>r.json()).then(console.log)"
```

Il volume si chiama `gattolandia-community-nas_gattolandia_data` e contiene SQLite, media e snapshot. Per un backup coerente ferma il progetto con `docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml --profile tunnel stop`, quindi archivia tutto il volume in una destinazione distinta e cifrata. Ad esempio, con NAS fermo, monta il volume in sola lettura nell’immagine NAS già presente e scrivi la copia da un terminale con accesso ristretto:

```sh
umask 077
image="$(docker inspect --format '{{.Image}}' "$container")"
docker run --rm --network none --read-only --user 0:0 \
  --mount type=volume,source=gattolandia-community-nas_gattolandia_data,target=/backup,readonly \
  --entrypoint tar "$image" -C /backup -czf - . > /percorso-backup/gattolandia.tar.gz
tar -tzf /percorso-backup/gattolandia.tar.gz
sha256sum /percorso-backup/gattolandia.tar.gz
```

Conserva anche la revisione dell’immagine e le copie protette di YAML e ambiente. Per provare il ripristino, verifica prima l’impronta dell’archivio e usa l’ID dell’immagine salvato durante il backup. Esegui da una shell amministrativa. Il comando iniziale rifiuta il riuso del volume della prova:

```sh
recovery=gattolandia-community-recovery_gattolandia_data
if docker volume inspect "$recovery" >/dev/null 2>&1; then
  echo "Scegli un nome di progetto di ripristino nuovo"; exit 1
fi
docker volume create "$recovery"
docker run --rm -i --network none --read-only --user 0:0 \
  --mount "type=volume,source=$recovery,target=/restore" \
  --entrypoint tar "$image" --numeric-owner -C /restore -xzf - < /percorso-backup/gattolandia.tar.gz
```

Per avviare la copia, tagga l’immagine come `gattolandia-community-recovery-nas:latest` e usa lo stesso Compose con `-p gattolandia-community-recovery`, `--no-build`, config ed ambiente separati con integrazioni disabilitate e senza attivare il profilo tunnel. Controlla salute, integrità SQLite e riferimenti ai media prima di sostituire il volume operativo. Per il controllo SQLite monta la copia ripristinata in lettura e scrittura, perché il database in modalità WAL può dover ricreare il file SHM anche durante una lettura. Mantieni gli invii disattivati fino alla riconciliazione descritta sotto.

## Configurazione dei servizi

1. **NAS.** Usa il volume Docker su disco locale al NAS, mai un database SQLite su SMB/NFS. Avvia un’unica istanza del servizio e usa il suo utente senza privilegi. Copia `config.example.yml` in `config.yml` e `.env.example` in `.env` sul NAS con accesso limitato. Genera `GATTO_SECRET` con almeno 32 byte casuali esadecimali. Mantieni tutte le integrazioni su `false` durante la predisposizione.
2. **Accesso Studio.** Registra in futuro una app OAuth Discord con redirect `https://api-gattolandia.gattogamer178.it/auth/discord/callback` e scope `identify`. Configura client ID e secret in ambiente. Metti l’ID owner fra virgolette in YAML. Gli eventuali editor legacy vengono importati solo per ID sconosciuti al DB; le righe revocate impediscono che il YAML riattivi il ruolo. Il servizio rivalida i grant dal DB a ogni richiesta protetta. Gli editor approvati si amministrano da Accessi Studio. Gli editor possono creare, salvare e ripristinare bozze, mentre solo l’owner può confermare un export.
3. **Moduli.** Conferma titolare e modalità per esercitare i diritti, periodi sul NAS, copie di backup, conservazione su Discord e GitHub e gestione degli esiti in sospeso. Pubblica l’informativa aggiornata. Compila `privacy.controller`, `retentionDays` (1–365), `retentionNotice` e porta `confirmed` a `true` solo dopo la verifica. Il contatto privacy scelto è [gatto_gamer178](https://discord.com/users/855094337985314817). Verifica permessi effettivi nei due canali Discord riservati e distinti, compreso lo storico per il bot. Configura ID server, canali e destinatario DM. Il token GitHub per i suggerimenti deve essere limitato a **Issues: write** nella sola repo privata configurata. Verifica che il token veda la repo come privata. Attiva `forms` solo dopo questi passaggi.
4. **GitHub Pages.** Configura la sorgente Pages su GitHub Actions e l’ambiente `github-pages`. Per il Diario, prepara un bucket S3 compatibile **privato** e dedicato agli snapshot Pages; non usare un bucket pubblico. In `config.yml`, `pagesStorage.endpoint` è l’endpoint HTTPS dell’account, `bucket` il nome del bucket, `region` la regione di firma (per R2 `auto`) e `prefix` il prefisso isolato `pages-snapshots`. In `backend/.env`, configura `PAGES_S3_WRITE_ACCESS_KEY_ID` e `PAGES_S3_WRITE_SECRET_ACCESS_KEY` per il backend: accesso limitato al solo bucket/prefisso, con `PutObject` e `DeleteObject`; non dare permessi di lista né accesso ad altri bucket. Mantieni `GITHUB_PAGES_TOKEN` separato, limitato a **Actions: write** nella repo pubblica, per dispatch e lettura dei run.

   Nel repository GitHub configura questi **Actions Secrets** per il runner: `PAGES_S3_ENDPOINT`, `PAGES_S3_BUCKET`, `PAGES_S3_REGION`, `PAGES_S3_PREFIX`, `PAGES_S3_READ_ACCESS_KEY_ID`, `PAGES_S3_READ_SECRET_ACCESS_KEY`. L’identità runner deve avere solo `GetObject` sul bucket/prefisso; non `ListBucket`, scrittura o accesso ad altri oggetti. Queste credenziali sono distinte da quelle di scrittura del backend e non sono input del workflow. Il dispatch passa soltanto ID revisione e SHA-256. Il workflow legge la chiave deterministica `pages-snapshots/<revisione>.zip`, verifica digest e allowlist prima di creare l’artefatto. Il job Pages mantiene `pages: write` e `id-token: write`; non esegue callback al NAS e non usa URL firmati.

   Dopo il passaggio alla nuova revisione, rimuovi dalle copie operative i vecchi `PAGES_DOWNLOAD_TOKEN` e `PAGES_REPORT_TOKEN`: non sono più letti né dall’applicazione né dal workflow. Non rimuovere o ruotare `GITHUB_PAGES_TOKEN`, usato dal backend per dispatch e monitoraggio.

   Il backend associa il run all’esatto nome `Pages · <ID revisione> · <SHA-256>`, memorizza ID e tentativo GitHub e, dopo un riavvio, interroga quel run specifico. I vecchi rilasci ancora pendenti sono riconciliati solo per stato: un run vecchio concluso non viene mai dichiarato Online e il vecchio percorso NAS non viene richiamato. “Online” richiede il job di packaging riuscito, la fase “Download and verify private snapshot” riuscita, il digest atteso nel nome del run e il deploy Pages riuscito. L’errore lascia intatto l’ultimo snapshot online. Gli ZIP privati restano disponibili mentre la release è pendente; il backend li elimina dopo 30 giorni solo per release terminali `Online` o `Errore`. Se il backend resta spento, gli oggetti restano nel bucket: non impostare una scadenza automatica del bucket che possa cancellare un oggetto ancora in uso. Nessuna credenziale scrive commit. [GitHub, workflow personalizzati per Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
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
- Lo stato **Online** arriva solo dopo un esito positivo del deploy Pages del run associato all’ID revisione e al digest atteso. Il runner legge lo ZIP dallo storage privato, senza collegarsi al NAS. Lo snapshot include tutto il Diario online e le sole immagini pubbliche ricodificate. Se generazione, upload, download, validazione o deploy falliscono, l’ultima release confermata resta il riferimento. Le copie di prova appartengono al profilo locale e il workflow GitHub non viene chiamato nel profilo locale.
## Lancio dei flussi pubblici

La vetrina funziona anche con l’API spenta. La disponibilità proviene da `GET /api/public/availability`, senza cookie e con CORS limitato all’origine esatta. Un controllo negativo o illeggibile non rende interattivi i moduli.

1. Conservare l’ultimo snapshot online e il relativo catalogo prima di ogni rilascio. Usare uno snapshot che includa gli articoli esistenti: l’export a catalogo vuoto è soltanto per l’anteprima locale. Verificare canonical, Open Graph, sitemap e puntatore robots sul dominio definitivo.
2. Predisporre la revisione NAS con i flag di raccolta spenti. Verificare `/healthz`, la provenienza dell’immagine installata e la risposta di disponibilità dall’origine pubblica. Il preflight riuscito non prova che una route GET esista. Lasciare `trustTunnel` secondo la topologia approvata.
3. Confermare i dati dell’informativa, le destinazioni, le basi per finalità e la conservazione prima di scegliere i flag. In un ambiente controllato provare `oauth` con callback `/auth/discord/callback` e scope `identify`, poi `newsletter` con consenso, DM bloccato, conferma e revoca. Verificare che una revoca precedente all’invio escluda il destinatario.
4. Abilitare in ambiente controllato `forms` e scegliere separatamente `applications` e `suggestions`. La candidatura richiede bot, server, canale riservato e destinatario DM. Il suggerimento richiede canale dedicato e token Issues della sola repository privata `gatto178-studio/gattolandia`. Verificare ricevuta, consegna e recupero dopo un esito ambiguo. Nei file precedenti, omettere le due opzioni individuali mantiene il significato di `forms: true`.
5. Lasciare `bugReports: false` finché sono approvati informativa e avviso pubblico e verificati `privacy.publicBugConfirmed` e `GITHUB_PUBLIC_BUG_TOKEN`, dedicato alla sola repository pubblica `gatto178-studio/gattolandia-community` con permesso **Issues: write** e distinto dai token per Issue private e Pages. Il nuovo invio crea direttamente un’Issue con i soli campi del modulo: non salva payload, riferimenti, esiti o coda nel database NAS; non importa file o link. Per una segnalazione con foto/video usare il modulo GitHub manuale. Un esito remoto ambiguo non viene riprovato automaticamente: il visitatore riceve l’avviso e il link alle Issue. Il rate limit e la chiave anti-doppio invio sono temporanei in memoria del singolo processo, non una deduplica persistente.
6. Aprire un flusso per volta, dopo una prova reale autorizzata con account e destinazioni di prova. `pages` abilita la pubblicazione da Studio e ha un rilascio indipendente. Per rollback spegnere il flag interessato nella configurazione autorizzata, verificare che il modulo scompaia e sospendere la rispettiva coda. Verificare gli esiti incerti prima di riprendere; non rispedire manualmente alla cieca. Per la vetrina ripristinare lo snapshot precedente completo; non generare un export vuoto per sostituire il Diario.

### Informativa da approvare e regole da discutere

- Confermare titolare e recapito operativo, basi distinte per ciascuna finalità, ruoli e destinatari, trasferimenti e garanzie applicabili, modalità di esercizio dei diritti e reclamo. Per orientare la verifica consultare gli articoli 13, 15–22 e 77 del Regolamento UE 2016/679.
- Validare l’eventuale durata di 30 giorni in `privacy.retentionDays` per gli invii NAS. Questo valore non cancella le copie esterne e non si applica automaticamente alle consegne ancora in coda, ambigue o in revisione. Confermare `noticeRetentionDays`, la gestione degli iscritti attivi, backup e ripristini, copie Discord/GitHub e log a monte. Non promettere cancellazioni da sistemi esterni senza una procedura.
- Bozza di partecipazione, da approvare prima di pubblicarla. Rispetto degli altri, niente molestie o diffusione di recapiti, niente accessi al playtest senza invito, segnalazioni della vetrina separate dalla moderazione di gioco. Confermare a chi segnalare, come gestire utenti più giovani, ricorsi e sanzioni; i 14 anni riguardano il percorso di candidatura.

## Diagnosi e aggiornamento della route pubblica sul Synology

Dalla replica operativa autorizzata, in sola lettura. Usa il progetto e il servizio
effettivi verificati da Container Manager. Gli esempi sotto assumono il progetto
`gattolandia-community-nas` e il servizio `nas`. Non usare `docker compose config`
senza `--quiet` e non stampare `.Config.Env`.

```sh
c="$(docker ps -q --filter label=com.docker.compose.project=gattolandia-community-nas --filter label=com.docker.compose.service=nas)"
test "$(printf '%s\n' "$c" | awk 'NF{n++} END{print n+0}')" = 1 || exit 1
docker inspect --format 'name={{.Name}} image={{.Config.Image}} id={{.Image}} revision={{index .Config.Labels "org.opencontainers.image.revision"}} service={{index .Config.Labels "com.docker.compose.service"}} {{range .Mounts}}{{println .Destination .Source .RW}}{{end}}' "$c"
docker exec "$c" node -e 'const fs=require("node:fs");const p=process.env.GATTO_CONFIG;console.log("configPath",p||"default");console.log("routeInImage",fs.readFileSync("/app/backend/src/forms.mjs","utf8").includes("/api/public/availability"));fetch("http://127.0.0.1:8780/api/public/availability",{headers:{Origin:"https://gattolandia.gattogamer178.it"}}).then(r=>console.log("availability",r.status,"cors",r.headers.get("access-control-allow-origin"))).catch(()=>{console.error("API locale irraggiungibile");process.exitCode=1;});'
```

Per l’aggiornamento autorizzato, mantenere il checkout e il progetto operativi.
Preparare l’immagine dalla revisione approvata con il comando `build nas`. Conservare
il tag dell’immagine precedente e un backup verificato. Mantenere i flag di raccolta
spenti e congelare le scritture Studio durante la finestra, perché lo schema 3
richiede il ripristino del backup se si torna a un binario che legge solo lo schema 2.

```sh
nas() { docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml "$@"; }
old="$(nas ps -q nas)"
image="$(docker inspect --format '{{.Image}}' "$old")"
docker tag "$image" gattolandia-nas-rollback:pre-residui
export GATTO_REVISION="$(git rev-parse HEAD)"
nas config --quiet
nas build nas
nas stop nas
```

A servizio fermo, archiviare il volume esistente con la procedura di backup
di questa guida. Conservare checksum e configurazione operativa nell’archivio
protetto. Provare il ripristino in un volume separato prima di continuare.
Il connettore Tunnel può restare in esecuzione. Il prossimo comando ricrea
soltanto `nas`, mantiene il volume e rimonta la configurazione originale.

```sh
nas up -d --no-deps --no-build --wait --wait-timeout 90 nas
curl -fsS https://api-gattolandia.gattogamer178.it/healthz
curl -fsS -H 'Origin: https://gattolandia.gattogamer178.it' https://api-gattolandia.gattogamer178.it/api/public/availability
```

Controllare la revisione con la diagnosi sopra. Lo stato deve rispondere `200`
con raccolta spenta. Verificare redirect di Studio e un accesso OAuth già
autorizzato. Testare separatamente candidature, suggerimenti, newsletter e bug.
Il profilo prudente di partenza usa `forms: false`, `applications: false`,
`suggestions: false`, `newsletter: false`, `bugReports: false`. Il valore
operativo di `oauth` e `pages` ha un ciclo proprio. A ogni attivazione di
`forms` impostare esplicitamente le due sottosezioni per non ereditare il
comportamento legacy. I due flag di conferma privacy richiedono approvazione.

Per rollback, fermare soltanto `nas`, riutilizzare l’immagine taggata e una copia
ripristinata del volume pre-migrazione. Applicare questo override a un **nuovo**
volume di recupero già ripristinato dalla copia verificata, senza sovrascrivere
il volume aggiornato. Mantenere i flag spenti e ripetere salute, OAuth e
riconciliazione prima di riaprire i flussi:

```yaml
services:
  nas:
    image: gattolandia-nas-rollback:pre-residui
volumes:
  gattolandia_data:
    external: true
    name: gattolandia-community-recovery_gattolandia_data
```

```sh
docker compose -p gattolandia-community-nas --env-file backend/.env -f backend/compose.yml -f /percorso/protetto/rollback.yml up -d --no-deps --no-build --wait nas
```

### Segnalazioni pubbliche della vetrina

Il form accetta solo pagina, problema, risultato atteso, passaggi e ambiente
tecnico. Dopo validazione il servizio manda un singolo `POST /issues` alla
repository pubblica fissa con `GITHUB_PUBLIC_BUG_TOKEN`; la credenziale è
separata da quella per le Issue private e da quella Actions di Pages. Non sono
accettati allegati o link a media: il sito non li scarica, archivia o
ripubblica. L’utente riceve il link dell’Issue soltanto dopo una risposta
GitHub verificata. In caso di timeout o risposta illeggibile il servizio non
ritenta e non dichiara successo. Controllare le Issue prima di ogni eventuale
invio manuale successivo.

Questo percorso non usa `submissions`, `deliveries`, file o SQLite. I limiti
anti-spam e l’idempotenza per chiave durano nella memoria del singolo processo;
non sopravvivono al riavvio e non sono una deduplica persistente. Le eventuali
tabelle della precedente prova **Revisioni bug** sono lasciate intatte per non
alterare database già esistenti, ma il nuovo handler e la coda non le leggono.
Le vecchie righe `bug` in coda sono conservate e non vengono inviate: vanno
riconciliate prima di qualsiasi migrazione che le riguardi.

Prima di attivare `bugReports`, l’owner deve approvare la policy di
pubblicazione, il testo privacy e `privacy.publicBugConfirmed`; configurare il
token dedicato con il solo permesso Issues: write nella repo pubblica; poi
rilasciare questa revisione, verificare disponibilità e fare una prova
autorizzata su una repo di test. Non attivare il flag sul codice precedente.

### Attivazione indipendente di Pages

`integrations.pages` abilita la pubblicazione da Studio ed è indipendente dai
flag di raccolta e da `privacy.confirmed`. Prima di abilitarlo, verificare che
il container monti `backend/config.yml` in sola lettura, che il repository e
ref siano `gatto178-studio/gattolandia-community` e `main`, che OAuth resti
attivo, che `GITHUB_PAGES_TOKEN` sia dedicato con Actions: write e che
`pagesStorage` e le credenziali `PAGES_S3_WRITE_ACCESS_KEY_ID` e
`PAGES_S3_WRITE_SECRET_ACCESS_KEY` siano configurati. Nel runner devono essere
presenti i sei Actions Secrets `PAGES_S3_ENDPOINT`, `PAGES_S3_BUCKET`,
`PAGES_S3_REGION`, `PAGES_S3_PREFIX`, `PAGES_S3_READ_ACCESS_KEY_ID` e
`PAGES_S3_READ_SECRET_ACCESS_KEY`; la loro presenza non prova i permessi IAM.
Se manca la configurazione storage, backend e Studio si avviano ma la sola
pubblicazione resta disabilitata con un errore esplicito. Dopo il cambio
`pages: true`, ricreare il
servizio senza build né `--renew-anon-volumes`, conservando volume, tunnel,
OAuth e segreti; controllare health, accesso Studio e disponibilità. Questo
abilita il pannello, ma non prova un dispatch né pubblica una bozza.

### Consegne Discord e runner Pages

Le notifiche Discord usano embed con menzioni disabilitate. Una candidatura ha
due consegne indipendenti: il canale riservato e, solo dopo la conferma del
canale, il DM al referente con il solo riferimento. Per un suggerimento il
runner salva prima l’URL `html_url` esatto restituito da GitHub; il messaggio al
canale contiene il link verificato all’issue privata. Se l’issue è già stata
creata, i retry riguardano il solo messaggio Discord. Le vecchie consegne con
solo numero e senza URL restano in verifica manuale e non ricreano l’issue.
Il nonce Discord è un hash stabile di invio, canale e tipo consegna: retry e
riavvii mantengono lo stesso nonce nella stessa destinazione, mentre il canale
e il DM della candidatura ne hanno due distinti. I log separano apertura del
DM e invio del messaggio e contengono solo destinazione logica, riferimento,
operazione, HTTP e codice Discord.

Il test DM Studio distingue l’accodamento (HTTP 202) dalla consegna: la scheda
mostra il risultato della coda, che diventa accettato, bloccato o errore solo
dopo la risposta dell’adapter Discord. La presenza online è facoltativa tramite
`integrations.gatewayPresence`; usa il bot già configurato, intent `0`, non è
avviata nel profilo locale e non blocca le chiamate Discord HTTP se il Gateway
non è raggiungibile.

Il workflow Pages non effettua chiamate all’API del NAS. Il backend prepara lo
ZIP con l’allowlist di `backend/src/content.mjs`, verifica il digest e lo
carica con chiave univoca `pages-snapshots/<release-id>.zip`; una condizione
S3 `If-None-Match: *` impedisce di sovrascrivere una chiave esistente. Il
dispatch contiene solo release ID e digest. Lo Studio riconcilia l’esatto run
GitHub con nome `Pages · <release-id> · <digest>` e memorizza ID e tentativo
del run; non sceglie il run più recente. Un run terminale fallito mostra fase,
HTTP filtrato e link GitHub quando disponibili. Il runner non riceve callback:
un deploy è Online solo se l’esatto run ha verificato il digest, ha caricato
l’artefatto pubblico e ha completato con successo il deploy Pages. I run
precedenti e il sito online restano intatti se una fase fallisce. Gli ZIP
privati restano mentre una release è pendente e vengono eliminati dal backend
solo dopo 30 giorni da uno stato terminale; se il backend resta spento, non
scadono automaticamente. Non applicare una lifecycle rule al bucket senza un
meccanismo che escluda i run in corso. La prova personale dei messaggi resta
separata dall’esito degli annunci agli iscritti.
Il Dockerfile normalizza i permessi delle sorgenti nell’immagine e verifica in
build la lettura di un file reso temporaneamente restrittivo, mantenendo il
processo finale come utente `node`.


## Studio: Galleria e aggiornamento alla versione 4

Gli editor possono caricare WebP ricodificati dal servizio, scegliere la
categoria, descrivere e ordinare le immagini nella scheda Galleria. La
rimozione dalla bozza non elimina alcun file. L’owner salva, apre l’anteprima,
conferma e controlla l’esito di Pages. Selezionare la foce soltanto per una
prova in gioco approvata. I concept statici restano nella vetrina.

Per aggiornare, attendere che non ci siano rilasci in corso ed eseguire un
backup coerente del volume privato come nella procedura sopra. Installare prima
il workflow Pages con l’allowlist estesa: continua ad accettare gli snapshot
precedenti privi di immagini Galleria. Solo dopo aggiornare il backend. Al
primo avvio la migrazione 004 copia i rilasci v3 con i relativi ID, versioni,
cataloghi, digest, stati e riferimenti ai run. Le release Galleria non hanno
un articolo associato. Per tornare al backend precedente occorre la copia
v3 del database e dei file del volume. Conservare separatamente il backup
più recente se nel frattempo sono state salvate bozze o pubblicati contenuti.
Il ripristino del backend non effettua un deploy Pages.

Avviare i rilasci dallo Studio. I nuovi job Pages rifiutano i rerun di uno
stesso workflow per evitare di ripubblicare uno snapshot superato. Evitare
dispatch manuali con UUID di vecchi snapshot. Il database ammette una sola
pubblicazione pendente per volta e vincola la conferma all’ultimo catalogo
online.

## Categorie del Diario e immagini collegate alla Galleria (schema 5)

Le categorie `Mondo`, `Sviluppo`, `Test` e `Annunci` vengono create dalla
migrazione additiva 005. L’owner può gestire i nomi e archiviare o riattivare
le categorie; l’ID resta stabile e gli articoli già assegnati conservano la
loro categoria archiviata. Le immagini del Diario selezionate in Studio
entrano nella Galleria nello stesso snapshot dell’articolo. Le immagini
interne partono escluse, le nuove copertine selezionate. Il catalogo pubblicato
è l’unica fonte: bozze, revisioni e immagini non selezionate non diventano
schede pubbliche. I file condivisi con una voce manuale della Galleria non
vengono copiati una seconda volta.

Prima di aggiornare un backend con dati, attendere la fine dei rilasci e fare
un backup coerente verificato del volume secondo la procedura sopra. Al primo
avvio del backend aggiornato, SQLite applica 005 da schema 4 senza riscrivere
bozze, revisioni, media o release. L’aggiornamento richiede una nuova immagine
del backend e il riavvio controllato del solo servizio NAS; la vetrina statica
non dipende dal NAS dopo il rilascio del nuovo snapshot Pages.

## Studio: Persone (schema 6)

La migrazione additiva 006 amplia il registro delle release per distinguere i
rilasci Persone e aggiunge una sola riga di bozza. I cataloghi delle release
precedenti restano invariati (`people = NULL` identifica uno snapshot anteriore
alla funzione); al primo avvio, Studio inizializza la bozza leggendo il profilo
pubblico del fondatore dal template `chi-siamo.html`. Le release successive
conservano sempre il catalogo Persone dell’ultimo snapshot online, compreso un
catalogo esplicitamente vuoto dopo un ritiro.

Prima dell’aggiornamento, attendere che non ci siano pubblicazioni pendenti,
fermare il solo servizio NAS e fare/verificare un backup coerente dell’intero
volume come sopra. Preparare la nuova immagine dal branch/revisione approvati,
eseguire `docker compose ... config --quiet`, quindi ricreare solo `nas` con il
volume e la configurazione operativi esistenti. Il primo avvio porta SQLite da
schema 5 a 6; controllare salute, login Studio, versione `PRAGMA user_version`,
presenza del fondatore e che non sia partita una release. La migrazione non
pubblica nulla: la prima release Persone parte solo da una conferma owner in
Studio.

Per rollback, fermare `nas`, conservare l’immagine nuova e ripristinare il
backup pre-migrazione in un volume di recupero distinto; avviare lì l’immagine
precedente con il Compose di rollback già descritto. Non riutilizzare il volume
migrato con un binario che legge solo lo schema 5. Il rollback del backend non
annulla né pubblica una release Pages: l’ultimo snapshot già online rimane
immutato.

## Studio e Roadmap (schema 7)

La migrazione 007 conserva il registro delle release, aggiunge il tipo roadmap, la colonna del catalogo e la tabella delle bozze. Le release precedenti senza catalogo usano i dati iniziali. Le API sotto `/api/studio/roadmap` richiedono la sessione owner. Le mutazioni verificano CSRF e versione, la pubblicazione richiede inoltre conferma e token di anteprima legato alla release online.

Prima dell’aggiornamento conserva un backup verificato a servizio fermo. Fino alla prima release roadmap, il rollback offline con `scripts/rollback-roadmap.sql` eseguito in modalità di arresto al primo errore conserva la tabella delle bozze per la riapplicazione. Dopo una release roadmap il rollback si arresta per proteggere lo storico. Conserva la copia completa dello schema 7 prima di ripristinare il backup 6 in un volume separato.

L’export CLI vuoto serve per verificare i template. Per provare il ciclo completo in simulazione usa `--local`, salva da Studio, visualizza l’anteprima e conferma solo in simulazione. Verifica `/local/site/` e `/local/export.zip`. Il limite rimane 80 MiB non compressi.
