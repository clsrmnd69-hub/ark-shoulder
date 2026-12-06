; ARK Shoulder: Italian text on the English language slot (the installer runs with Tauri's
; default English language). Plainer wording than Tauri's stock "kill it". {{product_name}} is filled in at run
; time by the CheckIfAppIsRunning macro. Included after Tauri's language file.
!pragma warning push
!pragma warning disable 6030
LangString appRunning ${LANG_ENGLISH} "{{product_name}} è ancora aperto. Chiudilo, poi avvia di nuovo questa installazione."
LangString appRunningOkKill ${LANG_ENGLISH} "{{product_name}} è aperto.$\nPremi OK per chiuderlo e continuare."
LangString failedToKillApp ${LANG_ENGLISH} "Non riesco a chiudere {{product_name}}. Chiudilo tu, poi riprova."
LangString ^Extract ${LANG_ENGLISH} "Copia di "
LangString ^OutputFolder ${LANG_ENGLISH} "Preparazione di "
!pragma warning pop
