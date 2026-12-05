# The Great Christmas Party Game

Browser party game for the julefrokost, hosted on Firebase (https://the-great-christmas-party-game.web.app).

| Page | Who | What |
|---|---|---|
| `/` | Players (phones) | Enter the game code, pick one of six characters |
| `/screen` | The big screen | Creates the game, shows the code, follows the admin, plays all sound |
| `/admin` | The host (phone) | Google login. Start, next/back, pause, show answer and score, points, soundboard, music |

## Sounds

Put audio files in `public/audio/<group>/`. A folder named after a character (`kasper`, `lasse` …) holds that person's lines; `klar.*` plays automatically when they join. `musik/` is background music. Any other folder becomes a group on the soundboard. `audio/manifest.json` is rebuilt on every deploy.

## Admin access

Only Google accounts listed under `/admins/<uid>` in the database can control a game. Add one with:

```
firebase database:set /admins/<uid> --data true
```

## Deploy

```
firebase deploy
```
