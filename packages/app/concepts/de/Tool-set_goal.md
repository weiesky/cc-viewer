# set_goal

Setzt ein Ziel für die Sitzung: eine Stopp-Prüf-Bedingung, die ein separater Evaluator überprüft. Claude fragt zuerst den Benutzer, es sei denn, die Worte des Benutzers haben das Ziel bereits angefordert.

## Wann verwenden

- Der Benutzer bittet Claude, weiterzuarbeiten, bis eine überprüfbare Bedingung erfüllt ist („weitermachen, bis die Tests bestehen")
- Ein langer autonomer Lauf braucht ein objektives Abschlusskriterium

## Aktivierung

- Erfordert, dass `/goal` verfügbar ist: Vertrauen für den Workspace und aktivierte Hooks sind erforderlich; nicht verfügbar, wenn `disableAllHooks` true ist oder `allowManagedHooksOnly` gesetzt ist.
- Nicht nutzbar in Agent-(Sub-Agent-)Kontexten.
- In neueren Versionen von `ProposeGoal` umbenannt (der SDK-Eingabetyp ist weiterhin `ProposeGoalInput`); der Name ist kleingeschriebenes Snake_case.

## Parameter

- Der Ziel-/Bedingungstext und ob eine Benutzerfreigabe erforderlich ist — siehe das in Ihrer Sitzung angekündigte Schema. Folgen Sie dem für `ProposeGoal`, seinen Vorgänger, dokumentierten Verhalten.

## Hinweise

- Die Bedingung wird von einem separaten Evaluator geprüft, formulieren Sie sie also objektiv — „alle Tests bestehen" funktioniert, „der Code ist gut" nicht.
- Ziele, die der Benutzer nicht angefordert hat, erfordern seine Freigabe, bevor sie wirksam werden.
- Vorgänger: [ProposeGoal](Tool-ProposeGoal.md) — derselbe Mechanismus für Sitzungsziele unter seinem früheren Namen.
