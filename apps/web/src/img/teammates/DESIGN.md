# Teammate portraits v3

The 17 original animal portraits share a close crop, dark plum outlines and
a brief blink. Silhouettes, markings and props distinguish roles at chat size.
The surrounding circle still identifies the individual by name.

## Roles

| Role | Portrait | Distinguishing detail |
|---|---|---|
| worker | Orange tabby | Ear flick and blue scarf |
| reviewer | Owl | Raised brow over round frames |
| researcher | Frog | Swaying sprout and flask |
| explorer | Fox | Reflective aviator goggles |
| analyst | Penguin | Headset and bouncing level meter |
| tracer | Rabbit | Perking ears and pink bow |
| investigator | Raccoon | Brown cap and magnifying glass |
| builder | Bear | Yellow hard hat |
| implementer | Octopus | Code headband and waving arms |
| auditor | Panda | Green visor and check mark |
| translator | Parrot | Moving beak and microphone |
| security | Husky | Blue shield |
| scanner | Bat | Scanning visor |
| expert | Sheep | Round spectacles and woolly fringe |
| executor | Falcon | Lightning crest |
| designer | Calico | Pink beret and moving brush |
| default | Seal | Whiskers and gold sparkle |

## Composition and motion

- Use a 100 × 100 viewBox. Keep all poses and strokes inside a circle of
  radius 48 centered at (50, 50). The chat surface does not clip overflow.
- Check the face at 32px in chat, at 14–18px in the team panel and active
  agent card, and at 10px beside the role label. Keep the name color visible
  in both themes. The card uses the static variant inset in its circle.
- Show a recognizable face immediately. Animate a single blink and a small
  role gesture, then settle within 1.2 seconds. Use absolute begin="0s" and
  fill="freeze". Every animated path must end at its static geometry. Keep
  path commands in the same order across all keyframes for interpolation.
- PortraitAvatar adds a shared entrance in chat and the team panel. The
  face springs up over the fixed identity disc. A matching ripple and
  sparkles fade by 760ms. Allow room for these decorations outside the disc.
  Keep them off static rows and respect reduced motion for both CSS and SVG.
- The user fallback is a human portrait in a teal hoodie. The unknown-model
  fallback is a robot with a moving antenna. Both live outside the role
  directory so neither can be assigned to a teammate by the name hash.
- The complete resting portrait must survive removal of every self-closing
  animate element. This is how teammateAvatars.js caches static portraits
  for history, compact surfaces and reduced motion.

## Subagent robots

Subagents have their own six grayscale SVGs in `../subagents/`. Search and
Explore use the moving lens. Plan uses the checklist. General tasks use the
spawn key to select the relay, terminal, forge or orbit robot. A conversation
without a spawn key uses the relay. Keep the order stable across releases.
The task card and filter chips use the static versions. The shared entrance
uses a neutral ripple and grayscale sparkles for robots.

## Inline SVG constraints

The app imports raw SVG strings and inserts multiple copies into the same
document. Run `node --test test/teammate-svg-assets.test.js` from the root.

- A1. Use only svg, path and self-closing animate elements.
- A2. No IDs, classes, defs, references, scripts, styles, event attributes,
  external content or repeated animations. The local alternate set in
  `marvel/` stays outside the application bundle.
- A3. Give every path an explicit fill, including fill="none" for lines.
  The team panel sets a fill on the root SVG.
- A4. Use #2b2233 for ink and light highlights to separate the face from
  vivid and pastel identity backgrounds. Robots use #202020 ink and neutral grays.
- A5. Use 3.5-unit outlines and 2.5-unit details with round caps and joins.
- A6. Keep each file within 10 KiB, including animation data.

To add a role, update its raw import, ROLE_MAP and matching rules in
`src/utils/teammateAvatars.js`, plus the role lists in the avatar tests.
The fallback hashes names into the ordered role list. Changing its size or
order can change existing identities.
