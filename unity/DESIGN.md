# CaseClosed art direction

## Coastal Radio

The playable investigation takes place just before sunset in a coastal radio studio. The award pedestal beneath the microphone silhouette is empty. From the desk the player can see the lighthouse, the control board and two workstations. Cabinet handles, the chipped mug and the caster chair are drawn as distinct foreground objects. The HUD uses dark green enamel, amber, warm paper, Oswald and Work Sans.

[Play the local Unity build](http://127.0.0.1:4178/) after running `npm run preview:studio` from the repository root. This serves the production WebGL client against the case API with in-memory storage and the demo case seed. The browser language selects Indonesian or English. [Art prompts and assets](Design/coastal-radio.prompt.md)

[Desktop playtest capture](Design/coastal-radio-playtest.jpg) · [Recorded mobile inspection](Design/coastal-radio-inspect.webp)

## Harbor Archive

In the harbor's records room, the ticket punch, shift ledger, card catalogue, and other objects are placed throughout the room. Their search portraits are cropped from the room illustration, so players can match what they see in the list to the actual objects. The daily case menu previews the assigned room before play.

## Station Lost Property and Projection Booth

The station watchman's lockbox has been forced open. The silver pocket watch is gone. Broken glass and muddy prints give players an entry point before they inspect the ledger and check staff access. In the projection booth, an empty tin, torn seal, and cut film show what happened to the missing premiere reel. Both scenes have seven inspectable objects aligned to the room illustration. Their witness statements, alibi locations and staff records use names that belong to the venue.

Four venues rotate by UTC case number. Culprits, clues, alibis and weekday modifiers still vary with the daily seed.

## Searching the studio

The opening strip shows the silhouettes and names of three objects. Select a strip entry to read a visual clue. Drag through the room to inspect the object itself. The magnifier can frame the selected object. Players may investigate props in any order. An observation stays until the next action. Confirmed evidence travels to the log, where selecting its entry recalls the observation. Each object has a minimum 44-pixel hit area. Keyboard focus brings an offscreen object into view. WebGL reads the browser’s reduced-motion preference.

Portrait keeps the search strip beneath the room. A wide desktop puts the list beside the panorama to give the counter and floor more screen space. The on-air lamp belongs to the studio window and its meter moves independently of the notebook.

## Daily player menu

The photo darkroom is the entry-screen backdrop, and the detective office frames the daily case record. The logo and coarser pixel portrait align at the first and last C rows. A case ticket starts or resumes the daily game. A rail opens the Reddit profile, case calendar, and score ledger with the top three and the player rank. The expanded game also exposes the accusation form and result. The home streak flag opens the daily record. The calendar separates recent outcomes from level progress. The radio mixer adjusts browser music and menu cues independently, while the Unity interview retains its own sound toggle. The menu reads progress without starting a session. Cases rotate at 00:00 UTC and the menu shows the next case time in the browser’s time zone.

The detective career uses lifetime solved cases, perfect cases, and promotions. The same daily case is open to players at every rank. Finishing a case keeps the daily streak, including a cold case. Weekly scores refresh each week. The analysis board compares discovered evidence with recorded testimony and sends challenges to the same server endpoint as Unity interviews. Local preview uses in-memory storage and accepts a fixed UTC date through `STUDIO_DATE`.

## Game references

- The object strip, search, and evidence review draw on the investigation loop shown by [Pretty Simple in Criminal Case](https://play.google.com/store/apps/details?id=com.prettysimple.criminalcaseandroid).
- The pan-and-find interaction takes cues from [Hidden Objects: Island Secrets](https://www.crazygames.com/id/game/hidden-objects-island-secrets) and the supplied game screenshots.
- Keep the observation available for later deduction, following the scene-reading structure of [The Case of the Golden Idol](https://www.thegoldenidol.com/the-case-of-the-golden-idol).

## Hackathon demo

Show the first meaningful tap quickly, then use an actual clue to challenge a suspect. Make the payoff a single readable verdict with a spoiler-free comment share. The same case gives a subreddit a common subject to discuss, and the next day's case gives players a reason to return. Keep the EN start path self-explanatory on a phone.

The official deadline is **9 December 2026, 09:00 WIB**. Prepare an app listing link, a playable Reddit demo post and test subreddit, an English description, and a root README with play instructions. An optional video should be under one minute, show real gameplay, and have an English version. App upload and playtesting are the submission path. General publishing review is separate. [Event overview](https://redditgameofday2026.devpost.com/) · [Official rules](https://redditgameofday2026.devpost.com/rules)
