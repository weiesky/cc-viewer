# OfferChromeSetup

Ask the user to install the Claude in Chrome extension when a task needs a browser but none is connected. Returns whether the user connected the extension or declined.

## When to Use

- A task requires browser control (the Claude in Chrome extension) and no browser connection is detected

## Activation

- Conditional: offered in interactive sessions when a browser-requiring task arises and the extension is not detected — at most once per session.

## Parameters

- No required parameters; the offer copy and flow are built in. Optional fields are described by the schema advertised in your session.

## Notes

- The result is `connected` or `not_now` — respect a decline and find a non-browser path instead of re-asking.
- Because it fires at most once per session, only offer when a browser is genuinely required.
