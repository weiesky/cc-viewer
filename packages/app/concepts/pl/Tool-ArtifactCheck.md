# ArtifactCheck

Sprawdzaj warunki wstępne publikacji artefaktu (lub projektu design-sync) i zgłaszaj, dlaczego publikacja nie może być kontynuowana, gdy nie są spełnione.

## Kiedy używać

- Przed publikacją, aby potwierdzić uprawnienia sesji (plan, logowanie, możliwość), zamiast ponieść porażkę w trakcie publikacji
- Diagnozowanie odrzuconej publikacji: narzędzie zgłasza, który warunek wstępny nie został spełniony

## Aktywacja

- Część zestawu narzędzi artefaktów; to samo ograniczenie co `Artifact`. Powiązane flagi `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` istnieją w binarce 2.1.346; ich dokładne mapowanie na to narzędzie nie jest publicznie udokumentowane.

## Parametry

- Opisane przez schemat wskazywany w twojej sesji; spodziewaj się adresu URL artefaktu lub zamiaru publikacji do sprawdzenia.

## Uwagi

- Dokładne zachowanie wywnioskowano z dowodów z binarki (ciągi reguł uprawnień i rozliczania tokenów) — zweryfikuj względem swojej wersji, zanim oprzesz się na szczegółach.
- Pomyślna kontrola niczego nie publikuje; dalej używaj samego narzędzia `Artifact`.
