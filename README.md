# The Great Christmas Party Game

Browser party game for the julefrokost, hosted on Firebase (https://the-great-christmas-party-game.web.app).

| Page | Who | What |
|---|---|---|
| `/` | Players (phones) | Enter the game code, pick one of six characters |
| `/screen` | The big screen | Creates the game, shows the code, follows the admin, plays all sound |
| `/admin` | The host (phone) | Google login. Start, next/back, pause, show answer and score, points, soundboard, music |

## Sounds

Put audio files in `public/audio/<group>/`. A folder named after a character (`kasper`, `lasse` …) holds that person's lines; Lasse is the game master, not a player. When someone joins, the big screen plays `skud/pistolskud.mp3`. `musik/` is background music. Any other folder becomes a group on the soundboard. `audio/manifest.json` is rebuilt on every deploy.

## Practice rounds

Every chapter starts with a practice round. In each content list (kendisser, steder, forbind)
the first item has `"practice": true`. It plays like any other round and shows the points it
would have given, but nothing is added to the scores and it gets no news. The real rounds are
numbered without it ("Prøverunde", then "Type 1 af 2"). See `public/js/runde.js`.

## Kender du typen (Kapitel 1)

The people, clues and answers are kept out of this public repo. They live in Firebase under
`/content/kendisser`, which only admins can read. Locally they sit in `content/kendisser.json`
(ignored by git; see `content/kendisser.example.json` for the format), and the pictures go in
`public/img/kendis/` (also ignored by git, but deployed). Upload after editing:

```
firebase database:set /content/kendisser content/kendisser.json
firebase deploy --only hosting
```

## Hvor i verden? (Kapitel 2)

Same idea: the places live in Firebase under `/content/steder` (admin only), locally in
`content/steder.json` (ignored by git; see `content/steder.example.json`), with the photos in
`public/img/steder/`. Each place needs a short `name` (shown on the map), `lat`, `lng` and an image, and can have a `note` shown under the name. Upload after editing:

```
firebase database:set /content/steder content/steder.json
firebase deploy --only hosting
```

## Admin access

Only Google accounts listed under `/admins/<uid>` in the database can control a game. Add one with:

```
firebase database:set /admins/<uid> --data true
```

## Deploy

```
firebase deploy
```

## Hvad hører sammen? (Kapitel 3)

Every board has a title and pairs of boxes; a box has a `text`, an `image` or both. The boards live
in Firebase under `/content/forbind` (admin only), locally in `content/forbind.json` (ignored by git;
see `content/forbind.example.json`), with the pictures in `public/img/forbind/` under neutral file
names. Each right string gives half a point. Upload after editing:

```
firebase database:set /content/forbind content/forbind.json
```

