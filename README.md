# Gattolandia

![Gattolandia: illustrazione concettuale dell’isola a forma di gatto, con due laghi e rilievi sul mare](assets/hero.webp)

**Un mondo Minecraft in italiano, da costruire e abitare insieme.**  
Progetto community indipendente, in sviluppo. La prima tappa è un’alpha Survival privata; l’apertura al pubblico è un obiettivo futuro, senza una data annunciata.

[Esplora la roadmap](#roadmap) · [Scopri come collaborare](CONTRIBUTING.md) · [Apri il sito in locale](#il-sito)

> **Progetto non ufficiale di Minecraft.** Non approvato da Mojang o Microsoft e non associato a loro.

## Un mondo che si esplora, non solo uno spawn da lasciare

La Terra di Gattolandia è pensata come un mondo di isole, regioni, fiumi, laghi e mari. Al centro dell’identità del progetto c’è **l’isola di Gattolandia**: il profilo di una testa di gatto, due laghi come occhi, un rilievo come naso e un fiume continuo fra due foci. I riferimenti principali restano riconoscibili; coste e terreno devono sembrare naturali, con biomi ispirati all’Italia anziché disegnati al blocco.

- **Survival prima di tutto.** Si parte vicino all’esperienza vanilla, senza roleplay obbligatorio. La community potrà dare forma agli insediamenti, ai collegamenti e alle infrastrutture.
- **Una Terra da attraversare.** Il perimetro di progetto è **200.000 × 200.000 blocchi**: una scelta di scala, non una mappa già generata o disponibile.
- **Java e Bedrock insieme.** Il traguardo è il cross-play senza mod obbligatorie sul client, usando plugin e datapack sul server. L’accesso e la compatibilità vanno verificati prima di ogni apertura; nessuna promessa indiscriminata per dispositivi o console. I pacchetti risorse previsti non richiedono l’installazione di un modpack.
- **Rotte, stati ed economia.** La visione comprende trasporti su terra, acqua e aria, una mappa web 2D leggera e gli **Urvi** come valuta di gioco comune. Stati e valute locali, patenti per grandi mezzi e controllo del traffico (ATC) sono funzionalità future, non attive.
- **Un mondo persistente.** L’obiettivo è far crescere città e paesaggi senza reset periodici; eventuali sistemi industriali e di automazione saranno facoltativi.
- **Oltre la Terra.** Luna, Marte e gli altri pianeti fanno parte della visione a lungo termine. L’obiettivo è realizzare viaggi percepiti come continui; la fattibilità e l’ordine di rilascio restano da verificare.

## Su cosa si basa

Il progetto sviluppa prima il nucleo Survival. L’approccio tecnico prevede un server Java con **Paper**, il ponte verso Bedrock con **Geyser e Floodgate**, e l’uso ragionato di plugin, datapack e pacchetti risorse. Si riusa e si adatta dove ha senso, dopo aver verificato compatibilità e licenze. La mappa web, la wiki, il coordinamento via Discord e le eventuali funzioni in gioco con AI rientrano nella visione successiva. Non sono prerequisiti per il Survival di base. L’aspetto del terreno viene giudicato su regioni rappresentative, non sulla sola riuscita di una build. La scelta del generatore definitivo non è annunciata.

**Questa repository pubblica contiene la vetrina temporanea della fase di sviluppo, lo Studio del Diario e il relativo servizio NAS.** Contiene il sito, le illustrazioni, la roadmap e la guida per contribuire. Non contiene il codice del server, i mondi, le configurazioni operative o i materiali di lavoro privati. Il sito pubblico non coincide con l’apertura del server di gioco.

## Roadmap

![Carta di viaggio di Gattolandia: prototipi, alpha Survival privata, playtest su invito, server pubblico, rotte e spazio](assets/roadmap.svg)

[Apri l’illustrazione a dimensione intera](assets/roadmap.svg) · [Versione testuale della roadmap](ROADMAP.md)

Le tappe indicano l’ordine di massima, non scadenze. Il passaggio alla fase pubblica richiede prove di stabilità, compatibilità e gestione della community.

## Chi contribuisce

- **Gatto** — fondatore, responsabile della direzione del progetto, delle priorità e delle revisioni finali.
- La lista accredita soltanto contributi effettivi e con l’accordo della persona interessata. [Crediti e immagini](CREDITS.md).

Si può dare una mano con test, costruzioni, documentazione, grafica, accessibilità o sviluppo.

- **Requisiti:** almeno **14 anni**; un account **GitHub** e conoscenze di base per usare Issue e pull request; un account **Discord**; saper usare almeno un agente AI, per esempio Codex, Claude Code, Gemini CLI o un equivalente. Non serve un abbonamento a pagamento.
- **Competenze utili, non obbligatorie:** programmare in Java; conoscere bene Minecraft o possedere il gioco; sviluppare frontend e/o backend web; usare Linux. Aiutano anche esperienza con plugin/datapack, QA, build, grafica o scrittura di guide. Il gioco serve per fare test in prima persona, non per candidarsi.
- **La collaborazione è volontaria e al momento non è previsto alcun compenso in denaro.**

Leggi la [guida ai contributi](CONTRIBUTING.md). I moduli passano per il servizio NAS e la raccolta pubblica è disattivata finché il titolare e la conservazione non saranno confermati.

## Il sito e lo Studio

Richiede Node.js 24. Dalla root del checkout pubblico, su Windows e con il checkout su una condivisione UNC:

```powershell
Set-Location backend
npm ci --ignore-scripts
$env:GATTO_PORT = "28780"
$env:GATTO_LOCAL_DATA = "data/community-second-verified"
node src/server.mjs --local
```

Apri [la vetrina](http://127.0.0.1:28780/), [la vetrina sotto il prefisso Pages](http://127.0.0.1:28780/gattolandia-community/) o [lo Studio](http://127.0.0.1:28780/admin/). Il profilo locale lega il server a loopback, usa il database separato `backend/data/community-second-verified` e offre profili fittizi owner/editor/utente non autorizzato. Scrivi solo dati di prova. Il pulsante di pubblicazione in questo profilo simula il runner e le destinazioni dei moduli.

Per un’anteprima solo statica delle nove pagine e dello stato vuoto, avvia questi comandi da `backend/`. Scegli una nuova cartella con `GATTO_EXPORT` se `data/export` esiste già.

```powershell
node scripts/local-site.mjs export
node scripts/local-site.mjs serve
```

Apri [la vetrina statica](http://127.0.0.1:8000/gattolandia-community/). Lo Studio mostra il link **Vedi sito simulato** dopo la prima pubblicazione riuscita. Per provare lo stesso snapshot su un server separato, scarica prima [l’archivio locale](http://127.0.0.1:28780/local/export.zip) dopo un deploy riuscito. Poi esegui `node scripts/local-site.mjs extract percorso/dello-snapshot.zip` al posto di `export`. Puoi fermare l’API mentre la vetrina statica continua a servire gli articoli.

La presentazione di tutte le pagine vive in CSS esterni. `assets/js/site.js` gestisce menu e tappe, `assets/js/forms.js` gestisce gli invii e `backend/admin/` contiene l’interfaccia riservata.

## Come aggiorno il sito

| Contenuto | File ed esempio | Anteprima locale |
| --- | --- | --- |
| Focus e tappe | [`roadmap.html`](roadmap.html), blocchi `FOCUS` e `ROADMAP`. Aggiorna la data del focus a mano, solo quando cambia il resoconto, e le informazioni in `<article id="tappa-2">`. Lo stesso contenuto appare sulla Home e sulla Roadmap, anche nell’export statico. | [Tappa 2](http://127.0.0.1:28780/roadmap.html#tappa-2) |
| Diario | [Studio](http://127.0.0.1:28780/admin/). Crea una bozza, scrivi titolo, slug, sommario e sezioni Markdown, quindi aggiungi la copertina con alt. **Immagine al cursore** spezza un blocco Markdown senza cambiare l’ordine dei paragrafi. Ogni immagine può essere spostata con le frecce. In **Larghezza → Personalizzata** scegli una misura intera tra 1 e 100% della colonna o tra 1 e 1200 px, sempre contenuta nella colonna. I preset restano disponibili. Usa una firma pubblica approvata dall’owner. L’owner vede l’anteprima e conferma la pubblicazione. Lo slug resta stabile dopo la prima pubblicazione. [`diario.html`](diario.html) contiene il layout di partenza e lo stato vuoto. | [Diario](http://127.0.0.1:28780/diario.html) e anteprima dello snapshot pubblicato |
| Team e crediti | [`chi-siamo.html`](chi-siamo.html), commento `TEAM`. Aggiungi un profilo approvato con `<h3>Nome pubblico · Ruolo</h3>` e descrizione breve. Aggiorna i link verificati nel blocco `PROFILI` e registra il credito in [`CREDITS.md`](CREDITS.md). | [Persone e ruoli](http://127.0.0.1:28780/chi-siamo.html#profili) |
| Contatto | [`collabora.html`](collabora.html), commento `CONTATTO`. Aggiorna l’`href` del link «Repository pubblica». Il recapito per le richieste privacy è in [`privacy.html`](privacy.html). | [Contatti](http://127.0.0.1:28780/collabora.html#contatti) |

Lo Studio ricava gli slot dalle pagine pubbliche. Per aggiungerne uno, usa per esempio `<div data-slot="mondo-note" data-slot-label="Il mondo · Note" data-slot-version="1"></div>` in una pagina già inclusa nell’export. Gli ID sono univoci e stabili. Aggiorna l’etichetta liberamente, ma incrementa la versione se cambi la destinazione editoriale dello slot. Uno slot spostato o rimosso (oppure con versione diversa) richiede una nuova selezione prima di pubblicare quella bozza. Gli articoli già online restano nell’archivio.

### Due riprese dell’Atlante

La Home controlla con lo scroll due sequenze WebP prerenderizzate dello stesso modello 3D. Il poster è il fotogramma zero. I successivi vengono richiesti quando la camera si muove. Il browser conserva al massimo dodici fotogrammi decodificati per ripresa. Con JavaScript o media indisponibili, restano poster, contenuti, CTA e mappa. Le riprese rispondono allo scroll anche con movimento ridotto.

Per rigenerare il concept, esegui `python tools/render_atlas.py` con NumPy e Pillow. Il generatore è uno strumento offline. Il sito esportato ha bisogno soltanto dei WebP in `assets/atlante/` e di `assets/js/atlante.js`. Se cambi il numero dei fotogrammi, aggiorna i conteggi nel generatore, in `index.html`, nelle due allowlist `backend/src/content.mjs` e `backend/scripts/pages_snapshot.py`, quindi riesegui `backend/tests/camera_ui.py` contro l’export statico.

### Marchio e favicon

I derivati pubblici si trovano in [assets](assets/README.md). La navbar usa `gattolandia-simbolo.webp` e `wordmark.webp` nello stesso link. Le favicon sono PNG da 16 e 32 px. Se sostituisci i derivati con nomi nuovi, aggiorna le nove pagine e le allowlist di `backend/src/content.mjs` e `backend/scripts/pages_snapshot.py`. Gli articoli ereditano brand e favicon dal Diario.

### Accessi e annunci

Nello Studio, l’owner apre **Accessi Studio**, inserisce l’ID Discord, un eventuale nome interno e una firma pubblica approvata, poi assegna il ruolo. **Revoca** chiude anche le sessioni Editor già aperte. Gli accessi non iscrivono agli aggiornamenti.

In **Annunci** salva una bozza con titolo, testo e un eventuale articolo online. Puoi mandare una prova solo all’owner. Controlla l’anteprima e il numero degli iscritti confermati prima di mettere l’invio in coda. La pubblicazione di un articolo non manda annunci.

Per avvio sul NAS, backup, credenziali, protezioni e verifiche locali vedi [`backend/README.md`](backend/README.md).

[Linee guida di Minecraft](https://www.minecraft.net/en-us/usage-guidelines).
