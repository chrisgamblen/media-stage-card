# Media Stage Card

One Lovelace card for a living-room setup of a TV, an amplifier and a streamer. It shows what's on and gives you the controls you use most, all in one place:

- **What's on:** the channel and programme with a progress bar, a streamer's app and now playing (poster, title, episode, progress), or music from a separate player such as a Roon zone. Long titles scroll gently back and forth.
- **Amplifier:** volume slider (only sent when you let go), mute, input switch and power.
- **TV inputs:** one tap per input, with the live one highlighted.
- **Channels:** a logo grid for your favourite channels, plus a Guide button at the end of the inputs row, there in every state.
- **Streamer:** a running-app badge, an app launcher, Home, play/pause and a d-pad.

It only uses Home Assistant theme variables (and Mushroom's font-size variables when they exist), so it follows your theme.

## Installation

### HACS (recommended)

1. In Home Assistant, go to **HACS**.
2. Click the three dots in the top right and select **Custom repositories**.
3. Add `https://github.com/chrisgamblen/media-stage-card` with the type **Dashboard**.
4. Search for **Media Stage Card** and click **Download**.
5. Reload your browser.

### Manual

1. Copy `media-stage-card.js` to `/config/www/media-stage-card/`.
2. Go to **Settings > Dashboards > ⋮ > Resources** and add `/local/media-stage-card/media-stage-card.js` as a JavaScript module.
3. Reload your browser.

## What the card shows

| What's happening | Top of the card | Panel at the bottom |
|---|---|---|
| TV on a channel | Channel logo, programme, start–end times, progress bar | Channel grid |
| TV on the streamer's input, with media reported | Poster (or the app's icon), title, episode, progress, transport | Apps, with the running one highlighted |
| Streamer on its home screen, Settings, Play Store or screensaver | One slim row: home screen logo, the screen's name, remote | Apps |
| TV on the streamer's input, nothing reported | The app's icon, Back, play/pause, remote | Apps, with the running one highlighted |
| TV on another input | Input icon and name | none |
| Amp on the music input and music playing (or TV off) | Album art, track, artist, progress, transport | none |
| TV off | "TV is off" | none |

- **Paused** shows in amber before the episode or track details. Playing needs no word.
- The header power button is the TV's. The amplifier has its own power button in its row.
- **Guide** (or tapping the programme) opens the TV's more-info dialog. Pair it with a browser_mod `popup-card` to show a TV guide there.
- If a media entity can't be controlled (for example a Plex session that only reports what's playing), the transport buttons go to the streamer entity instead, which sends media keys.

## Configuration

A full example for a Sony Bravia, a Primare amplifier, a Roon zone and an Nvidia Shield is in [`examples/living-room.yaml`](examples/living-room.yaml). The short version:

```yaml
type: custom:media-stage-card
name: Living room
tv:
  entity: media_player.tv
inputs:
  - name: TV
    icon: mdi:television
    tuner: true
  - name: Shield
    icon: mdi:android
    source: HDMI 3
    match: SHIELD
    panel: shield
channels:
  - id: BBC ONE HD
    logo: /local/images/channels/bbc-one.png
amp:
  entity: media_player.amplifier
  max_volume: 60
shield:
  entity: media_player.shield
  remote: remote.shield
  apps:
    - match: plex
      name: Plex
      icon: /local/images/apps/plex.png
      launch: plex://
```

### Options

| Option | Description |
|---|---|
| `name` | Header text. Default `Living room`. |
| `marquee` | Long titles scroll back and forth. Default `true`. `false` cuts them off with … |
| `tv.entity` | The TV's media_player. Leave out the whole `tv` block for a TV Home Assistant can't see: the card becomes a Shield card (power wakes and sleeps the Shield, no inputs or channels). One of `tv` or `shield` is required. |
| `inputs[]` | `name`, `icon`, and `source` (the TV source to select) or `tuner: true`. Optional `match` (other source names the TV reports for this input), `panel: shield` (show the streamer hero and app row), `tap_action` (replaces the default `select_source`). An input also matches a source that starts with its name ("HDMI 3 (eARC/ARC)") or the HDMI port in `media_content_id`. |
| `channels[]` | `id` (the `media_content_id` to play, also matched against `media_channel`), `logo`, optional `name`, optional `tap_action`, `show: false` (only for its logo when it's on: no shortcut tile). |
| `channel_columns` / `app_columns` | Grid columns. Default 4 and 5. |
| `guide` | `false` hides the Guide button. `guide_action` replaces the default more-info. |
| `amp` | `entity`, `name`, `max_volume` (slider range), `marks` (volumes to mark on the slider, e.g. `[25, 35]`; tap a marker to jump to it), `pretty: true` (only even volumes or multiples of 5), `sources[]` (`source`, `name`), `tv_source`. |
| `music` | `entity` (for example a Roon zone) and `amp_source` (the amp input it plays through). |
| `shield` | `entity` (Android TV Remote media_player: state, keys, transport), `remote`, `name`, `launch_entity` (an ADB media_player: package names in `launch` open with its `select_source`), `media[]` (players to read now playing from; the first one playing or paused wins), `apps[]`. |
| `shield` (player only) | With no `tv` and no `shield.remote`, `shield.entity` can be any single media player, such as Plex on an iPad. The card then shows only the buttons that player supports. See [`examples/plex-player.yaml`](examples/plex-player.yaml). |
| `shield.name` | What the card calls the Shield when it's off in Shield-only mode. Default `Shield`. |
| `shield.apps[]` | `match` (text matched against the running `app_id` / `app_name`), `name`, `icon`, `launch` (a deep link with `://`, or a package name), `launch_type`, `tap_action`, `show: false` (recognise it, but leave it out of Apps). An app with no `launch` or `tap_action` (such as the launcher, `match: tvlauncher`) is never a tile, but its icon still shows when it's running. |

Actions (`tap_action`, `guide_action`) take the usual `action: perform-action | more-info | navigate | url`.

## Tips

- **App icons:** white icons on a transparent background are tinted with the theme's text colour, so they suit light and dark themes. Colour icons are shown as they are. Tightly cropped icons show largest.

- **Amp input:** if your amplifier entity doesn't report `source`, the card guesses from the music player (music input when it's playing and the TV is off) and draws the guess as an outline.
- **Launching apps on an Nvidia Shield:** Android TV Remote often refuses package names, and some apps (Nvidia's iPlayer build) have no deep link. Add the Android Debug Bridge integration and set `shield.launch_entity` to its media_player, and every package name opens reliably.
- **Now playing for other apps:** [`examples/shield-media-session.yaml`](examples/shield-media-session.yaml) reads the Shield's media session over ADB and creates `sensor.shield_media_session`. Add it to `shield.media`. SmartTube reports titles, Prime Video only play state, iPlayer and ITVX nothing.
- **Bravia slow to show "on":** the Bravia integration checks a TV in standby only every 120 seconds. [`examples/bravia-standby-poll.yaml`](examples/bravia-standby-poll.yaml) checks every 10 seconds instead.

## License

Apache-2.0
