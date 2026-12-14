# ShowOnboardingRolePicker

Mostra una riga cliccabile di chip di selezione del ruolo durante l'onboarding di Cowork, consentendo all'utente di scegliere il ruolo che modella il suo percorso di onboarding.

## Quando usare

- Solo all'interno del flusso di onboarding di Cowork, quando l'utente deve scegliere un ruolo per continuare

## Attivazione

- Vincolato alla sessione di onboarding di Cowork; l'insieme dei ruoli mostrati è definito dal client.
- Disattivato nelle normali sessioni di terminale e ovunque altrove.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; l'elenco dei ruoli stesso proviene dal client, non dal modello.

## Note

- Questo è uno strumento di rendering UI: il suo risultato è la selezione dei chip dell'utente, non dati che recuperi tu.
- Fuori dal flusso di onboarding non è affatto registrato — non aspettarti di trovarlo in una sessione normale.
