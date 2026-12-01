# CaseClosed art direction

**B-02 draft for Dev A review.** [Interactive crime-scene preview](Design/crime-scene.html) · [Original scene illustration](Design/tkp-missing-award.png)

## The missing award

A volunteer walks into a cramped community office before dawn. The amber desk lamp is still on, the cup is warm, and a dusty pedestal has an award-shaped gap. A rain-streaked window lights the rest of the room in teal. The missing object gives the scene a focal point. The chair, monitor, cup and other props give the player somewhere to start.

Draw the room as a three-quarter cartoon noir illustration with uneven ink lines, gouache shadows and a few exaggerated silhouettes. Group the detail into the desk, the wall and the floor. Keep small objects legible against their immediate surroundings. Reserve ink outlines for meaningful edges and the warmest light for the desk. Use paper ivory `#F3ECDE` and manila `#E5D9C2` for case records, ink `#28221E` for text, and oxblood `#982F29` for discovered evidence and the result stamp.

## References and application

| Reference | CaseClosed decision |
| --- | --- |
| Screenshots supplied by Ilyas | Make the room the largest part of the screen. Arrange props as traces of an event. Keep the evidence tray immediately under the room. |
| [The Case of the Golden Idol](https://store.steampowered.com/app/1677770/The_Case_of_the_Golden_Idol/) | An inspected object should yield an observation the player can weigh against a statement. The answer should become defensible through inference. |
| [Duck Detective](https://store.steampowered.com/app/2637990/) | Use comic timing and a low-stakes subject. Make the props and suspects recognizable by silhouette. |
| [Return of the Obra Dinn](https://obradinn.com/) | Use a narrow palette to unify the world and preserve visual separation between foreground props and background details. |
| [Anti-slop](https://github.com/miqdadbadjuber/anti-slop) and [Unslop](https://github.com/heydamir/unslop) | Audit the screen as a whole. One focal point, few controls, practical text, and feedback from the object's state. The dusty award outline is the signature detail. |
| [OpenGame reference lookup](https://github.com/nexu-io/opengame/blob/main/skills/openmotion-game/references/game-lookup.md) and [stylization](https://github.com/nexu-io/opengame/blob/main/skills/openmotion-game/references/game-stylization.md) | Identify what each reference contributes, then define the game’s own camera, silhouettes, palette, and motion. Use original assets and carry a single visual language through the room, portraits, and result. |

## Interaction and typography

Use seven inspectable objects and 44 × 44 CSS-pixel hit areas in the mobile mockup. Keep all seven targets visually equivalent before they are inspected so the player must actually investigate. An inspected target changes shape or icon. If a clue is found, its card arrives in the tray within 200 ms. Keep the report readable until the next inspection. Respect reduced motion.

Use Oswald 600 on headings and verdict stamps and Work Sans 400 for reports and controls. The Latin and Latin Extended subsets include WOFF2 files for the browser and static TTF files for TextMeshPro atlas generation. Both licenses are included.

## Hackathon demo

Show the first meaningful tap quickly, then use an actual clue to challenge a suspect. Make the payoff a single readable verdict with a spoiler-free comment share. The same case gives a subreddit a common subject to discuss, and the next day's case gives players a reason to return. Keep the EN start path self-explanatory on a phone.

The official deadline is **9 December 2026, 09:00 WIB**. Prepare an app listing link, a playable Reddit demo post and test subreddit, an English description, and a root README with play instructions. An optional video should be under one minute, show real gameplay, and have an English version. App upload and playtesting are the submission path. General publishing review is separate. [Event overview](https://redditgameofday2026.devpost.com/) · [Official rules](https://redditgameofday2026.devpost.com/rules)

The original illustration was generated with the built-in ImageGen tool for the fictional missing-award case. It lives with the design references. The production case data, session transitions, and verdict come from the Devvit API.
