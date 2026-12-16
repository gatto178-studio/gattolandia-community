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

**Questa repository pubblica è la vetrina del progetto.** Contiene il sito, le illustrazioni, la roadmap e la guida per contribuire. Non contiene il codice del server, i mondi, le configurazioni operative o i materiali di lavoro privati. Il sito pubblico non coincide con l’apertura del server di gioco.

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

Leggi la [guida ai contributi](CONTRIBUTING.md). Il modulo del sito prepara una bozza locale: non invia candidature e non crea account. Il canale Discord verrà comunicato quando sarà pronto.

## Il sito

Estrai la cartella e apri [`index.html`](index.html) nel browser. Il sito usa HTML, CSS e JavaScript senza dipendenze esterne, backend, cookie o account applicativi. I collegamenti interni funzionano anche sotto il percorso di un progetto GitHub Pages.

```text
index.html             Sito pubblico
README.md              Presentazione
ROADMAP.md             Tappe in formato accessibile
CONTRIBUTING.md        Come collaborare
CREDITS.md             Persone e materiali
assets/
  css/                 Aspetto e animazioni
  js/                  Roadmap interattiva e bozza locale
  hero.webp             Illustrazione concettuale
  roadmap.svg          Carta di viaggio vettoriale
  favicon.svg          Simbolo del progetto
```

Prima di pubblicare, aggiungi un recapito di progetto scelto da Gatto per le richieste sul sito e sul server. Tienilo separato dal futuro canale per le candidature e non usare indirizzi personali senza autorizzazione.

Per pubblicare, carica **il contenuto** della cartella in una nuova repo pubblica separata e configura GitHub Pages con sorgente **Deploy from a branch → main → / (root)**. Non cambiare la visibilità della repo privata e non importarne lo storico. Il file `.nojekyll` mantiene l’output statico così com’è. [Documentazione GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages).

[Linee guida di Minecraft](https://www.minecraft.net/en-us/usage-guidelines).
