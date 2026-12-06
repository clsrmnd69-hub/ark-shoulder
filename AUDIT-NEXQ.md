# Audit di NexQ prima del fork (ARK Shoulder)

- **Base:** `naxhq/NexQ` (licenza MIT), commit `e7106ebb569b42bfd61081554165ce8239776f89` ("chore: release v3.6.0", 05/12/2026).
- **Data audit:** 06/12/2026.
- **Metodo:** clone in cartella nuova, sola lettura e ricerca nel codice. Nessuna compilazione, nessuno script del repo eseguito. Esclusi dal conteggio i file di test (`*test*`, `testdata/`, moduli `#[cfg(test)]`).
- **Ambito:** `src-tauri/src` (Rust), `src/` (React), `scripts/`, `index.html`, `vite.config.ts`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities`, `src-tauri/nsis*`, `.github/workflows`, `package.json`, `src-tauri/build.rs`.

## 1. Esito in breve

| # | Punto | Esito |
|---|---|---|
| 1 | Telemetria, statistiche d'uso, crash report | **Nessuna.** Niente posthog, sentry, mixpanel, amplitude, segment, datadog, bugsnag, rollbar, plausible, gtag, umami né in Rust né in TS né nelle dipendenze. Le uniche parole "telemetry/analytics" sono NexQ che le **spegne** negli agenti CLI che lanciava. |
| 2 | Server in ascolto (porte aperte) | **Nessuno** nel codice di produzione. Ogni `TcpListener::bind` è nei test. I due server MCP usano solo stdio. |
| 3 | Contatti senza azione dell'utente | Tre: (a) aggiornamento automatico verso GitHub di NexQ 10 s dopo l'avvio e ogni 4 ore, con download automatico; (b) prova di Ollama su `localhost:11434` 2 s dopo l'avvio; (c) la procedura del primo avvio prova `localhost:11434` e `localhost:1234`. (b) e (c) restano sul PC. |
| 4 | **Rischio grave** | L'aggiornamento puntava ai rilasci di NexQ con la loro chiave pubblica: **un fork lasciato così si sarebbe sovrascritto con NexQ**. → cambiato (vedi §8). |
| 5 | Punti deboli | `"csp": null` e `withGlobalTauri: true`; modelli di traduzione OPUS-MT scaricati senza controllo dell'impronta da un ramo non fissato; l'installer scarica ed esegue in silenzio `vc_redist` senza controllo dell'impronta. |
| 6 | Intestazioni che identificano l'app | Solo verso OpenRouter: `HTTP-Referer: https://nexq.app`, `X-Title: NexQ` (`llm/openai_compat.rs:336-337`, `llm/openrouter_models.rs:210-211`). |

## 2. Aggiornamento, note di rilascio, GitHub

| file:riga | Destinazione | Dati | Quando |
|---|---|---|---|
| `src-tauri/tauri.conf.json:84-87` | `https://github.com/naxhq/NexQ/releases/latest/download/latest.json`, chiave minisign `333EFC94A407E29A` | GET (IP, user agent) | Sempre: `src/hooks/useUpdater.ts:381-382` (10 s dopo l'avvio, poi ogni 4 h) |
| `src/hooks/useUpdater.ts:137-138`, `src/stores/updaterStore.ts:87` | asset del rilascio GitHub | — | Scarica da solo per impostazione (`autoUpdate: true`), installa all'uscita |
| `src/lib/changelog.ts:31,38` (da `components/UpdateDialog.tsx:191`) | `https://raw.githubusercontent.com/naxhq/NexQ/v{versione}/CHANGELOG.md` | GET | Quando si apre la finestra dell'aggiornamento |
| `src-tauri/src/net/mod.rs:411-422` | `HEAD https://api.github.com/` | — | Solo se l'utente prova il proxy nelle impostazioni |

## 3. Fornitori di intelligenza artificiale (scelti dall'utente)

| file:riga | Destinazione | Dati | Quando |
|---|---|---|---|
| `llm/mod.rs:101-111` | Ollama `localhost:11434`, LM Studio `localhost:1234/v1`, `api.openai.com/v1`, `api.anthropic.com`, `api.groq.com/openai/v1`, `generativelanguage.googleapis.com`, `openrouter.ai/api/v1` | richieste, trascrizioni, documenti di contesto, schermate (scorciatoia Chiedi), chiave | Su azione dell'utente e nelle elaborazioni automatiche (note, riassunti) una volta scelto il fornitore. Le riunioni segnate private sono escluse (`ai_privacy.rs`). |
| `llm/custom.rs` | indirizzo scelto dall'utente | come sopra | facoltativo |
| `llm/gemini_cache.rs:58,114` | `generativelanguage.googleapis.com` | contesto in cache | facoltativo (Gemini) |
| `llm/openrouter_models.rs:208-211` | `openrouter.ai/api/v1/models` | chiave, Referer, X-Title | elenco modelli OpenRouter |
| `lib.rs:416-429, 556-577` | `http://localhost:11434` | — | sempre, 2 s dopo l'avvio (solo sul PC) |
| `rag/embedder.rs:163,234,275`, `rag/config.rs:39` | Ollama (locale per impostazione) | pezzi di documenti | facoltativo, spento per impostazione |

## 4. Trascrizione in cloud (l'audio esce dal PC)

| file:riga | Destinazione |
|---|---|
| `stt/deepgram.rs:423,469`, `stt/deepgram_flux.rs:53` | `wss://api.deepgram.com/v1/listen`, `/v2/listen` |
| `stt/cartesia.rs:55` | `wss://api.cartesia.ai/stt/turns/websocket` |
| `stt/azure_speech.rs:104,399` | `{regione}.stt.speech.microsoft.com` |
| `stt/azure_mai_streaming.rs:295-301` + `src/lib/azureMaiSdk.ts:183` | Azure, dalla pagina tramite `microsoft-cognitiveservices-speech-sdk` |
| `stt/groq_whisper.rs:384,841` | `api.groq.com/openai/v1/audio/transcriptions` |
| `stt/whisper_api.rs:26,229`, `src/lib/whisperApi.ts:11` | `api.openai.com/v1` o indirizzo scelto |
| `import/cloud.rs`, `import/providers.rs`, `import/transcribe.rs` | Deepgram, Groq, OpenAI o Whisper personalizzato (file importati interi) |
| `web_speech` (frontend) | Web Speech API della pagina: in WebView2 manda l'audio a un servizio Microsoft online |

## 5. Traduzione in cloud

`translation/deepl.rs:15,17` (DeepL), `translation/google.rs:5,107` (Google Translate), `translation/microsoft.rs:36,80,126,146` (Microsoft Translator). Testo e chiave. Facoltativo.

## 6. Download di modelli

| file:riga | Sorgente | Impronta controllata |
|---|---|---|
| `stt/local_engines/model_registry.rs:184-632` | `huggingface.co`, `github.com/k2-fsa/sherpa-onnx/releases` | **Sì**, SHA-256 per ogni modello (`downloader.rs:84-127`). Attenzione: con impronta vuota il controllo viene saltato (`downloader.rs:121`); oggi nessuna voce è vuota. |
| `translation/opus_mt_registry.rs`, `opus_mt_manager.rs:191-213, 309-318` | `huggingface.co/Xenova/opus-mt-*/resolve/main/...` | **No**, e ramo non fissato. |
| `scripts/fetch-onnxruntime.mjs` (prima di ogni build) | `github.com/microsoft/onnxruntime/releases/download/v1.24.2/...`, riserva `api.nuget.org` | **Sì**, SHA-256 fissato per ogni archivio. |

## 7. Calendario, MCP, processi avviati

- **Calendario ICS** (`calendar/fetch.rs:55-89`): solo se l'utente incolla un link; solo `https`; ogni 15 minuti.
- **MCP:** `nexq --mcp` (riunioni, sola lettura, spento per impostazione) e `nexq --notes-mcp` (note), entrambi stdio. `mcp_install/` scrive la voce di NexQ nelle configurazioni di Claude Desktop, Cursor, Codex, OpenCode, Claude Code.
- **Processi avviati:** CLI `claude`, `codex app-server`, `agy acp`, `opencode` (`llm/cli_agent/...`), terminale per il login (`commands/cli_agent_commands.rs:201-210`), comandi MCP configurati dall'utente (`llm/cli_agent/mcp_handshake.rs:564`), `sherpa-onnx` dalla cartella modelli (`stt/sherpa_*.rs`), `explorer` per aprire cartelle.
- **tauri-plugin-shell:** permesso `shell:default` (solo `open`, niente `execute`). Usato da 8 punti dell'interfaccia per aprire link, compresi i link nelle risposte dell'IA (dopo conferma).
- **Installer:** `src-tauri/nsis-hooks.nsh:26-31` scarica `https://aka.ms/vs/17/release/vc_redist.x64.exe` e lo esegue in silenzio, senza controllo; `nsis/installer.nsi` scarica il bootstrapper di WebView2 da Microsoft se manca.
- **CDN e immagini:** nessuna risorsa remota caricata. Gli indirizzi cdn.jsdelivr in `components/icons/ProviderLogos.tsx` sono solo commenti.

## 8. Cosa cambia in ARK Shoulder rispetto a questo audit

| Punto | Intervento |
|---|---|
| Aggiornamento verso GitHub di NexQ | Indirizzo cambiato al nostro dominio, chiave pubblica da generare nostra (segnaposto finché non c'è); note di rilascio lette dal nostro dominio; link a GitHub di NexQ tolti dall'interfaccia. |
| `"csp": null` | CSP restrittiva: solo risorse dell'app, connessioni solo all'IPC di Tauri. Le chiamate ai fornitori le fa il lato Rust. |
| Trascrizione in cloud (§4) | Spenta nel registro dei fornitori e tolta dall'interfaccia, compresa Web Speech; SDK Azure non più caricato. L'audio non esce dal PC. |
| Traduzione in cloud (§5) | Spenta (restano la traduzione con l'IA scelta e OPUS-MT locale). |
| Agenti CLI e "fonti personali" MCP (§7) | Spenti: nessun processo esterno avviato, comandi tolti dall'IPC. |
| MCP verso altre app (§7) | Tolti `meetings_mcp`, `mcp_install` e gli avvii `--mcp`. |
| `tauri-plugin-shell` | Tolto. I link si aprono con un comando nostro che accetta solo `https`. |
| macOS / Linux | Tolti dalla build, dalla CI e dagli script; il codice non compila fuori da Windows. |
| Intestazioni OpenRouter | Riportano ARK Shoulder, non più nexq.app. |
| `vc_redist` senza controllo | Aperto: va verificata la firma Microsoft del file prima di eseguirlo (da fare nella revisione Security). |
| OPUS-MT senza impronta | Aperto: va fissato a un commit e aggiunta l'impronta (non serve per la prima versione: la traduzione è facoltativa). |
