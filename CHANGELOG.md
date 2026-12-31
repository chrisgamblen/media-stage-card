# Changelog

## v0.8.0

- **Just a player.** With no `tv` and no `shield.remote`, the card works for a single media player, such as Plex on an iPad: `shield: { entity: media_player.plex_ipad }`. It shows the artwork, summary and progress, with only the buttons that player supports. Power, Back and Remote are gone, and it says "Nothing playing" when idle or unavailable. Setups with a TV or a Shield remote are unchanged. See `examples/plex-player.yaml`.

## v0.7.2

- `amp.pretty: true`: the volume slider only lands on even numbers or multiples of 5 (33 becomes 32, 35 stays), while dragging and when sent.

## v0.7.1

- Guide button: an 18% info-blue fill with no outline and a white icon, in place of the blue icon.

## v0.7.0

- **Guide everywhere.** The Guide button now sits at the end of the inputs row in every state (TV, Shield, console, TV off), so you can see what's on without switching. Its icon is in the info colour. With the TV off the inputs dim but Guide stays bright. The Guide pill beside the live programme is gone, giving the title the full width; tapping the programme still opens the guide.

## v0.6.1

- TVs that don't report their source (older Samsungs): when the Shield is awake, the card assumes the TV is on the Shield's input and shows the Shield view.

## v0.6.0

- **Shield-only mode.** `tv` is now optional: with just a `shield:` block (for a TV Home Assistant can't see), the card shows the Shield all the time, and its power button wakes and sleeps the Shield. When it's off the card says "Shield is off". See `examples/kitchen-shield-only.yaml`. Existing configs are unchanged.

## v0.5.9

- Channels can be listed just for their logo: `show: false` on a channel keeps it out of the shortcut grid, but the logo still shows when that channel is on (same option as apps).

## v0.5.8

- Thinner bars, to the design standard: media progress 2px (was 3px), volume slider 3px (was 4px).

## v0.5.7

- Volume markers (`amp.marks`) are shortcuts: a clean tap on one sets that volume. Taps elsewhere on the track and scrolls still do nothing.

## v0.5.6

- Volume is protected from stray swipes. It only changes when you grab the slider's thumb and drag sideways; tapping the track or scrolling the page across the slider does nothing. The keyboard still works.

## v0.5.5

- The button left of play/pause on the streamer is now **Back** instead of Home. It goes up one level, and in most players stops playback and returns to the show. Home is still in the remote's d-pad.

## v0.5.4

- System-screen row: the logo is dimmed to the supporting-text grey and a little smaller (14px), with more space before the screen's name, so the name reads first.

## v0.5.3

- Android TV system screens (home screen, screensaver, Settings, Play Store, Assistant) get one slim row: the logo of your `tvlauncher` app entry, the screen's name and the remote. No Home or play/pause, as there's nothing to play. Apps the card doesn't know get the same row with a tidied name.
- Logos above the controls and in place of a poster are cropped to what's drawn, so their left edge lines up with the text above, whatever padding the PNG has.

## v0.5.2

- Selected buttons and tiles (inputs, TV/Roon, channels, apps, the d-pad centre and play/pause) keep the text colour. The tint and outline show the selection, so logos stay true to their brands. Quiet icon buttons such as power and remote still turn primary when on.
- The Guide button's icon uses the text colour too, so primary is kept for state.

## v0.5.1

- Bigger icons on the power, Home, remote, previous and next buttons (20px), and on the d-pad (18px). Play/pause is a 40px circle.
- Beside a poster, the Plex summary (`media_summary`) fills the space under the title. A long one drifts slowly up and back, and stays still when the device asks for reduced motion.

## v0.5.0

Follows the shared card design standard.

- Buttons are 34px tall with a light tint and a faint outline, and a 44px tap area. Corners are 10px on buttons and 12px on tiles, with 8px between buttons and 12px between rows. Play/pause uses the soft active style.
- The app badge in the header is gone. The running app is highlighted in **Apps** (was "Launch app"), and apps that report no title show their icon above the controls, including the home screen.
- **Paused** shows in amber before the episode or track details.
- White app icons are tinted with the theme's text colour and turn primary when running. Colour icons are unchanged.
- New `amp.marks` option: faint markers on the volume slider, e.g. `[25, 35]`.
- Buttons light up when Home Assistant accepts a command and flash red when it's refused.
- The card glides to its new height (for example when the remote opens) and only redraws the parts that changed, which keeps it smooth in the companion app.

## v0.4.1

First release of Media Stage Card: one Lovelace card for a TV, an amplifier and a streamer.

- What's on: channel and programme with progress, streamer app and now playing, or music from a separate player (e.g. a Roon zone). Long titles scroll.
- Amplifier: volume slider (sent on release), mute, input switch, power.
- TV inputs, a channel logo grid with a Guide button, and a streamer app launcher with Home, play/pause and a d-pad.
- Matches inputs by source, aliases, prefix or HDMI port; launches apps by deep link, package name (via an ADB media player) or a custom tap_action.
- Theme-agnostic: only Home Assistant theme variables and Mushroom font sizes.

See the README for installation and options, and `examples/` for a full living-room setup.
