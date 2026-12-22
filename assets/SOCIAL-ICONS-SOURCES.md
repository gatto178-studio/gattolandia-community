# Marchi dei collegamenti ai profili

Aggiornato il 22 dicembre 2026. Non sono previste richieste remote: gli unici simboli utilizzati sono incorporati nello sprite locale `icons.svg`. Le forme SVG e i relativi `viewBox` restano quelli delle fonti; nel sito i simboli sono monocromatici e ad alto contrasto.

## Simboli presenti nello sprite

| Marchio | Asset usato | Fonte e versione | Condizione applicata |
| --- | --- | --- | --- |
| Discord | `social-discord`, Symbol bianco, `viewBox="0 0 64 48"` | [Discord Brand Guidelines](https://discord.com/branding), asset ufficiale `Symbol.svg` ospitato dal kit Discord; acquisito il 21 dicembre 2026, senza numero di versione pubblicato | Discord indica che il simbolo va usato quando il marchio è chiaramente visibile o già noto. Per questo il collegamento mostra anche il nome “Discord”; il simbolo non è ricolorato. |
| GitHub | `social-github`, Invertocat bianco, `viewBox="0 0 98 96"` | [GitHub Brand Toolkit](https://brand.github.com/foundations/logo), `GitHub_Logos.zip` → `SVG/GitHub_Invertocat_White.svg`; acquisito il 21 dicembre 2026, senza numero di versione pubblicato | Il toolkit indica l’uso dell’Invertocat come pulsante sociale che porta a un profilo o progetto GitHub. Il simbolo non è modificato e non suggerisce un’affiliazione. |
| X | `social-x`, `viewBox="0 0 24 24"` | [Simple Icons](https://github.com/simple-icons/simple-icons/releases/tag/16.41.0), release fissata **16.41.0**, `icons/x.svg` | Il marchio è reso bianco e usato soltanto sul collegamento al profilo X. La guida X descrive il logo in bianco o nero e le combinazioni logo/username per identificare un account. La release non riporta una licenza specifica per questa icona: valgono le indicazioni di [Simple Icons](https://github.com/simple-icons/simple-icons/blob/16.41.0/DISCLAIMER.md) e le regole del titolare del marchio. |

## Altri simboli presenti nello sprite e condizioni dei marchi

- **Twitch**: il kit [Brand Assets](https://brand.twitch.com/) fornisce SVG; acquisito il 21 dicembre 2026, senza numero di versione pubblicato. Le [linee guida](https://legal.twitch.com/en/legal/trademark/) dicono che l’uso dei loghi su siti web di terzi non viene generalmente approvato e la specifica eccezione del Glitch riguarda gli account social con il nome del canale. Il sito incorpora ora `social-twitch` dalla release Simple Icons indicata sotto; la cautela sull’uso del marchio resta applicabile.
- **Instagram**: nel [Brand Resource Center](https://www.meta.com/en-gb/brand/resources/instagram/instagram-brand/) Meta richiede di usare soltanto risorse scaricate dal proprio centro. In questo intervento non è stato ottenuto un SVG ufficiale verificabile; il sito incorpora ora `social-instagram` dalla release Simple Icons indicata sotto.
- **YouTube**: la [guida ufficiale](https://developers.google.com/youtube/terms/branding-guidelines) indica 100 px come altezza digitale minima standard; le icone più piccole sono previste per implementazioni YouTube Data API. Questo collegamento è più piccolo e il profilo non implementa quell’API, il sito incorpora ora `social-youtube` dalla release Simple Icons indicata sotto; l’asset non equivale a una verifica di conformità alle condizioni.
- **TikTok**: le [regole TikTok for Developers](https://developers.tiktok.com/docs/en/getting-started-design-guidelines) vietano loghi, icone e simboli senza autorizzazione scritta preventiva. Non è stata fornita un’autorizzazione; il sito incorpora ora `social-tiktok` dalla release Simple Icons indicata sotto.


`social-link` resta l’icona generica del sito web già raccolta nello sprite Lucide, con licenza in `LICENSE-Lucide.txt`. Le chiavi salvate per i profili non cambiano.

- **Twitch, Instagram, YouTube, TikTok**: SVG originali dalla release [Simple Icons 16.41.0](https://github.com/simple-icons/simple-icons/releases/tag/16.41.0), rispettivamente icons/twitch.svg, icons/instagram.svg, icons/youtube.svg, icons/tiktok.svg. Slug e path sono incorporati senza modificarne la geometria nello sprite locale. Simple Icons non assegna licenze per singola icona; si applicano [disclaimer](https://github.com/simple-icons/simple-icons/blob/16.41.0/DISCLAIMER.md) e condizioni dei titolari dei marchi.
