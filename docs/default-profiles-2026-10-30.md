# Färdiga standardprofiler — 2026-10-30

Uppföljning till Sidecar-reparationen. Användaren valde färdiga standardmodeller som går att använda direkt. Tidigare beslut att lämna röstkonfigurationen gäller därför inte längre standardprofilerna. Egna röstmodeller och deras inställningar har inte ersatts. Bildmodellerna har därefter flyttats till ai-pic-studio enligt [produktuppdelningen](product-separation-2026-10-30.md); denna rapport beskriver musikappens röstprofiler.

## Profiler

| Funktion | Standardmodell | Källa och villkor |
| --- | --- | --- |
| RVC | PhoenixStormJr RVC V2 default voice | [Modellkälla](https://huggingface.co/PhoenixStormJr/RVC-V2-default-voice), MIT, skapare PhoenixStormJr. Revision `22e4cd2b759f5da8cbfc2c0b05efc200fbfc4256`; checkpoint och index verifieras med SHA-256. |
| DiffSinger | Yohji DS v1.1.0, röst Oneno | [Team BRAPA:s publicerade paket](https://github.com/Team-BRAPA/diffsinger-models/releases/tag/i4), Team BRAPA + nJokis Labs. Personlig, icke-kommersiell användning med attribution; originalets `tou.txt` och vocoderlicens följer med. Paketets SHA-256: `72420c04c416b8267ed69d9bc8b9fe0d9e4311ba8d086b4fef17483471150b2e`. |

DiffSinger-profilens texttolkning använder engelska ord från CMU-ordboken, lokalt utan NLTK-nedladdningar. Röstbanken har flera språk, men den nya standardprofilens textfrontend ska inte beskrivas som stöd för godtycklig svensk text. Okända ord ger ett tydligt fel i stället för att den valda rösten tyst ersätts med DSP-toner. En egen kompatibel profil kan användas för andra språk.

## Hantering

- RVC:s modell och index finns under Studio-datamappens `addons/vocal-rvc/models/studio-default`.
- DiffSinger-rösten finns under `addons/diffsinger/voices/studio-default`. Dess ONNX-kedja använder duration, pitch, akustisk modell och vocoder. Rösten saknar variance-embeds och behöver därför ingen separat variance-prediktor.
- DiffSinger-kedjan körs med `diffsinger-utau==0.3.8` och `cmudict==1.1.1` i den befintliga isolerade Python-miljön. Torch 2.2.2 och NumPy 1.26.4 behålls. Efter paketinstallationen verifierades även de tidigare PyTorch-baserade DiffSinger-importerna.
- Egna RVC-modeller/modellmappar och egna DiffSinger-experiment tar företräde. Inga globala miljövariabler eller personliga projekt har ändrats.
- Hämtning sker vid installation/reparation. Uppstart, statuskontroller och inferens hämtar inga nya modeller. En ofullständig standardprofil räknas inte som körklar.
- RVC:s verifierade standardval är även sparat i datamappens `sidecar/.env.vocal` för den befintliga installationen. Befintliga egna modellval bevarades; en eventuell tidigare fil säkerhetskopierades före tillägget.

## Verifiering före produktuppdelningen

- RVC: riktig röstkonvertering av två sekunder syntetiskt ljud. Inferens med den isolerade motorn lyckades; det normaliserade Studio-flödet verifieras i `build/default-profile-verification.json`.
- DiffSinger: riktig text-/notbaserad syntes av “Hello world”, tre sekunder, stereo 44,1 kHz. Ändliga och icke-tysta sampel. Även kanalordning och omsampling är regressionstestade.
- Status-API med den uppdaterade Sidecar-källresursen: HTTP 200; `rvc` och `diffsinger` hade både `runtimeReady=true` och `offlineReady=true` med de installerade modellfilerna.
- Python: 355 godkända, ett överhoppat och ett bortvalt med CI-filtret `not slow`; en librosa-varning för syntetiskt testljud.
- JavaScript: 790 godkända tester i 149 filer. ESLint och produktionsbygget godkända.

Detaljerade resultat och testljud sparas lokalt under den ignorerade `build`-mappen: `default-profile-verification.json`, `default-profile-health.json`, respektive `*-profile-live.log` och de genererade WAV-filerna. Testerna ovan avser profilinstallationen före produktuppdelningen och är inte en kontroll av det senare appbygget. Den ursprungliga rapporten med bildmodellernas kontrollresultat är bevarad i ai-pic-studios `desktop/migrations/music-image-tools/docs`.
