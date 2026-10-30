# Musik och bild i separata appar — 2026-10-30

AI Music Studio innehåller musik- och ljudfunktioner. FLUX-bildgenerering, BLIP/CLIP-bildanalys och Canvas hör till [ai-pic-studio](https://github.com/Druttzen/ai-pic-studio).

## Produktgräns

- Music behåller MusicGen, ACE-Step, stem-separation, genreanalys, röstfunktioner, mastering och ljudexport. RVC:s och DiffSingers färdiga standardröster behålls.
- FLUX text-till-bild och bildreferens, bildanalys samt Canvas tas bort från Music-appens gränssnitt, pluginregister, installation och bild-API:er.
- Lokal **Cover / Remix** är en ljudfunktion som skapar musik från en referenslåt och stannar i Music.
- Befintliga musikprojekt, exporter och bildmetadata i sparade projekt bevaras. Metadata innebär inte att ett bildverktyg är installerat.
- Appar kan utbyta portabla filer genom [Music Exchange](music-exchange.md). Music installerar eller startar inte bildappens verktyg.

## Lokal modellflytt

Sex befintliga Hugging Face-modellkataloger har flyttats från Music-appens cache till `C:\ai-pic-studio-models\huggingface`:

- `black-forest-labs/FLUX.1-dev`
- `black-forest-labs/FLUX.1-schnell`
- `unsloth/FLUX.1-dev`
- `unsloth/FLUX.1-schnell`
- `Salesforce/blip-image-captioning-base`
- `openai/clip-vit-base-patch32`

Flytten sker inom samma enhet och bevarar hårda länkar mellan redan delade modellfiler. Modellerna laddas inte ned på nytt. Modellernas licens- och proveniensfiler följer med.

ai-pic-studios modellprofiler finns i `F:\ai-pic-studio\ComfyUI\models\studio_flux`. Flyttverktyget finns i bildprojektets `desktop/scripts/import-music-image-models.py`. Röstmodeller, ljudmodeller och delade Python-beroenden som ljudfunktionerna använder ligger kvar i Music-appens data.

Tidigare bildkällor och installationsrapporter bevaras som migrationsreferens under ai-pic-studios `desktop/migrations/music-image-tools`. Dessa äldre Music-specifika filer är inte aktiva bildplugins i Music och beskriver inte bildappens aktuella installation.

## Verifiering och leverans

Efter flytten verifierades följande separat från de äldre profil- och reparationsrapporterna:

- 759 JavaScript-tester godkända i 143 filer; 346 Python-tester godkända och två överhoppade. Lint och diffkontroll godkända.
- Den apphanterade ljudmotorn startade med uppdaterade källor. Alla 14 rapporterade ljud-/verktygsfunktioner var körklara och redo offline, inklusive RVC och DiffSinger. Inga bildfunktioner fanns i statusregistret.
- De borttagna bild-API:erna `/cover`, `/cover-ref` och `/analyze-image` gav HTTP 404.
- 31 modellfiler kontrollerades efter flytten. Modellvikternas SHA-256 stämde med de verifierade värdena före flytten.
- FLUX Schnell och Dev genererade verkliga bilder vid 1024 × 1024 genom ai-pic-studios motor, med 4 respektive 50 steg. Byte mellan modeller och bildreferens testades också. Bildappen läser de bevarade BF16-modellerna med minnessnålare FP8-arbetsvikter för datorns 12 GB-grafikkort.

Canvas-data finns nu i `C:\ai-pic-studio-models\migrated-canvas`. Bildrelaterade poster har tagits bort ur Music-appens aktiveringsregister. De tidigare Python-bildmodulerna från Music-appens hanterade miljö har arkiverats i `C:\ai-pic-studio-models\migrated-music-plugin-source`.

Lokala kontrollrapporter finns i `build/music-runtime-after-migration.json`, `build/image-models-after-migration.json` och `build/image-data-migration.json`. Ett godkänt källkodstest eller webbbygge innebär inte i sig att en redan installerad desktopapp är uppdaterad; desktopleveransen är kontrollerad separat nedan.

Bildappens nya flik **Image tools** innehåller lokal BLIP-bildtext, CLIP-taggar och Canvas-export. Riktig lokal bildbeskrivning och H.264-video verifierades, inklusive AAC-ljud begränsat till videolängden och filnamn med svenska tecken och emoji. Fyra Python-tester täcker bildverktygen. Pic-appens bygg-, lint- och enhetstester är godkända, och paketets aktiva källor kontrollerades mot källprojektet. ZIP-paketet ligger under `F:\ai-pic-studio\desktop\release`.

Musikappens produktionsgränssnitt verifierades med Playwright: bildplugins filtreras även när en äldre bakgrundstjänst rapporterar dem, och ljudanalys samt ljudets Cover/Remix finns kvar. Rust: 56 tester godkända. Det frysta bakgrundsprogrammet analyserade en riktig WAV-fil och saknade samtliga tre bild-API:er. Musikappen är uppdaterad på sin befintliga installationsplats till 0.50.77. Vid riktig appstart rapporterade dess bakgrundstjänst version 0.50.77 och samtliga 14 ljud-/verktygsfunktioner som körklara och redo offline. Installerad körkod matchar det verifierade bygget, med enbart Tauris förväntade NSIS-markör som skillnad. Gamla inaktiva bildmoduler har arkiverats utanför Music, och installationsprogrammet rensar motsvarande gamla resursfiler vid framtida uppdateringar.
