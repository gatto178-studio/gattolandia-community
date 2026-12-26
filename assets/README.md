# Asset della vetrina
Qui vanno solo materiali destinati al pubblico. Per aggiungere screenshot e immagini usa formati WebP, PNG o SVG e indica l’origine in [CREDITS.md](../CREDITS.md). Prima di caricare uno screenshot, ritaglia IP, chat private, username non autorizzati e altri dati identificativi.

- `hero.webp` e `hero-small.webp`: due taglie della stessa illustrazione concettuale, non immagini del server.
- `roadmap.svg`: illustrazione storica esclusa dallo snapshot. Le fasi attuali provengono da Studio.
- `gattolandia-simbolo.webp` e `gattolandia-icon-{16,32}.png`: copie del simbolo 2D originale, `01_Gattolandia_Isola_2D_Texture.png`. Il PNG sorgente e il wordmark approvato sono distinti dai marchi Studio e GG178.
- `01_Gattolandia_Isola_Voxel.png`, `02_Gattolandia_Scritta_Voxel.png` e `Gatto178_Studio_03_Grafite.png`: originali di isola, wordmark e marchio Studio usati nel sito.
- `fonts/`: Sora e Manrope, copiati da Google Fonts con i rispettivi file `OFL-*.txt`. Barlow Condensed è mantenuto con la sua licenza preesistente.

Le versioni WebP del sito derivano dagli originali qui sopra. Il riquadro del team usa il marchio Studio; il profilo del fondatore usa il logo `Logo Gatto_Gamer178 Novembre 2025.png` (GG178). Entrambi gli originali restano nel checkout.


La navigazione usa il wordmark voxel originale in una copia WebP ottimizzata. L’emblema Studio disponibile ha il fondo opaco, mentre il logo GG178 è l’avatar personale. CSS ritaglia gli avatar in cerchio senza alterare i PNG sorgente.

Le icone `arrow-up-right`, `compass` e `bell` sono estratte da [Lucide](https://lucide.dev/) e raccolte in `icons.svg`. La licenza è in `LICENSE-Lucide.txt`.

Le icone dei collegamenti ai profili social sono elencate in [SOCIAL-ICONS-SOURCES.md](SOCIAL-ICONS-SOURCES.md), con fonte, versione o data di acquisizione e limiti d’uso verificati.

## Atlante HD 0.0.9

La carta pulita di 12.800 × 11.200 pixel è una rasterizzazione di rilievi campionati. La trasformazione è X = 25u − 182000 e Z = 25v − 120000. Gli estremi superiori sono esclusi. Irberg cade sul pixel (7280, 4800). Il dettaglio di 3100 × 3300 pixel, registrato sulla stessa carta con origine (6760, 4520), usa cinque blocchi per pixel e colloca Irberg a (2600, 1400). Nell’area dell’etichetta incorporata è stato usato il corrispondente ritaglio pulito mondiale. Il segnaposto viene disegnato dal browser.

Il livello di base misura 1600 × 1400. Le piramidi mondiali a larghezza 3200, 6400 e 12800 e il livello locale g sono divisi in WebP di lato massimo 800, qualità 90. I nomi seguono livello-colonna-riga con indici da zero. Il client richiede solo i tasselli visibili al livello scelto e conserva la base per il fallback. Con la miniatura dell’isola sono 318 file, 9.799.976 byte. Le due liste di esportazione includono la stessa griglia. Lo snapshot di verifica con quattro articoli occupa 28.671.586 byte prima della compressione, sotto il limite di 80 MiB. Le dimensioni cambiano con i contenuti editoriali.
