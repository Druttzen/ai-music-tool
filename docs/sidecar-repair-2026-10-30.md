# Sidecar, pluginer och data — 2026-10-30

Historisk reparationsrapport. Användaren beställde därefter färdiga standardmodeller och beslutade sedan att flytta alla bildfunktioner till ai-pic-studio. Se [röstprofiler och verifiering](default-profiles-2026-10-30.md) och [produktuppdelningen](product-separation-2026-10-30.md). Röst-, bild- och installationsstatusen nedan beskriver läget före dessa uppföljningar.

Undersökt version: 0.50.76 i `Druttzen/ai-music-tool`. Ändringarna finns lokalt i källkoden. Den installerade appen och dess paket har inte ersatts; den kopierar sina medföljande Python-källor vid start, så en ändring enbart i dess skrivbara paketkatalog skulle inte vara en beständig leverans.

## Reparerat i källkoden

- Plugin- och verktygsmanifest med giltig JSON men fel datatyp kunde krascha statuskontroll respektive uppstart. De behandlas nu som inaktiva/ofullständiga installationer.
- Felaktig struktur i `disabled-extras.json` kunde krascha kontrollen eller aktivera pluginer av misstag. Ogiltig struktur godkänns inte längre.
- Tomma eller skadade modellindex, felaktiga shardnamn och referenser utanför modellmappen kunde ge felaktig modellstatus. Kontrollen kräver nu en icke-tom viktkarta, relativa filnamn och befintliga viktfiler med innehåll. Hugging Face-cachens vanliga länkar till blobfiler stöds fortfarande.
- En pipeline med enbart exempelvis tokenizer kunde räknas som komplett utan modellvikter. Minst en komponent med vikter krävs nu.
- En misslyckad ACE-Step-ominstallation kunde behålla ett gammalt aktiveringsmanifest. Manifestet tas nu bort innan installationen börjar och skapas efter lyckad installation. Cachade modeller och andra filer bevaras.

Felen reproducerades med separata testdata före korrigeringen. De befintliga installerade aktiveringsfilerna kunde läsas och behövde inte skrivas om.

## Installerad miljö och modellfiler

Datamapp: `C:\Users\micke\AppData\Local\com.djmad.aimusiccreator.studio`.

- Python 3.12.10, torch 2.14.1+cu126, torchaudio 2.11.0+cu126. CUDA tillgängligt på RTX 4070 SUPER.
- Riktiga importkontroller godkända för MusicGen, Demucs, MelBand, genreklassificering, bildanalys och FLUX-motorn. Importkontroll laddar inte modellvikter och ersätter inte inferenstest.
- MusicGen small genererade faktiskt en sekund ljud på CUDA med seed 42: 32 000 sampel vid 32 kHz, mono, 24 bitar, alla sampel ändliga. Testet använde den installerade Python-miljön, befintlig modellcache och arbetsmappens källkod. Det är inte ett test av ett nytt appbygge.
- Statuskontrollen hittar modeller för Demucs htdemucs, MelBand clean, MusicGen small/stereo-small, ACE-Step turbo med 1.7B-språkmodell, genreklassificering och BLIP/CLIP. MFA, Java och FFmpeg har sina hanterade installationer. Dessa observationer är fil-/statuskontroller, inte nya inferenstester av varje plugin.
- MusicGen melody/medium och MelBand standard saknas i cachen. Detta hindrar inte de installerade small-/clean-varianterna.
- FLUX-cachen är ofullständig. En läsande åtkomstkontroll av modellens `model_index.json` gav `GatedRepoError`, HTTP 401 med den befintliga kontokonfigurationen. Nedladdningen kräver rätt Hugging Face-konto och modellbehörighet innan omslagsfunktionerna kan repareras färdigt. Inga inloggningsuppgifter ingår i rapporten.
- RVC och DiffSinger saknar valda röstmodeller/komplett röstkonfiguration. Användaren valde uttryckligen att lämna röstkonfigurationen tills vidare.
- xformers varnar att Triton saknas. Det korta MusicGen-testet på CUDA lyckades ändå.

## Verifiering

- Python: 339 godkända, ett överhoppat och ett bortvalt med samma `not slow`-filter som CI. En librosa-varning för syntetiskt testljud.
- JavaScript: 790 godkända tester i 149 filer.
- ESLint och kontroll av diffens blanksteg godkända.
- Ingen ny desktopapp byggd eller installerad. Inga ändringar publicerade till GitHub.

Lokala belägg i den ignorerade `build`-mappen: `sidecar-diagnostic-2026-10-30.json`, `sidecar-live-2026-10-30.log`, `musicgen-diagnostic-2026-10-30.wav`, `sidecar-tests-2026-10-30.log`, `unit-tests-2026-10-30.log` och `lint-2026-10-30.log`.
