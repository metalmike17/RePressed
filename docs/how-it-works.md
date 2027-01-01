# How RePressed works

- Needs Node 22 or newer and ffmpeg. Start: `./start.sh`, or `node server.js --open` (opens http://localhost:4747)
- Test: `npm test`. With `REPRESSED_STEMS=1` it also installs the separator and lifts a vocal.
- Downloads: `windows/build.ps1` and `linux/build.sh` make them, and GitHub builds and tests them on every push. A tag such as `v1.0.0` publishes them.
- Masters go to `~/Music/Mastered/<album>`. Originals are never modified and exports never overwrite.

`public/dsp.js` is the mastering engine, shared by live preview (`worklet.js`), analysis and export (`jobs.js`, in background threads) and tests.
Chain: EQ → 3-band compression → saturation → stereo width → true-peak limiter.
`STYLES` and `TARGET` in that file control the automatic sound.

Albums save automatically to `~/.local/share/repressed` (Windows: `%LOCALAPPDATA%\repressed`), including a copy of each source file, so they reopen even if the originals move.
Custom presets are in `presets.json` there. Started with `--open`, the app quits 5 minutes after its last window closes.

Stem mixer, vocal booth and vocal effects: `separate.py` splits songs with Demucs (Python environment in `~/.local/share/repressed/ai`, set up from the app with `uv`).
`public/stems.js` holds the mixer and vocal effects. `public/vocal.js` holds the mic and preamp voicings. They imitate each unit's general character and are not measured models.

## Clean up, splitting and turntables

- **Clean up** rebuilds clipped peaks and removes crackle, hiss and mains hum. Original always plays the untouched file.
- **Split into songs** cuts one long file into a new album. The original album stays.
- **Turntables** opens once a song's vocal has been lifted: two decks, a scratch mixer, eight pads (scratches, drums, cues) and four effects. *Record moves* stores what your hands did, so it can be replayed, layered and saved as FLAC in `~/Music/Mastered/Scratch mixes`.
- **Use your phone** turns a phone on the same Wi-Fi, or tethered over USB, into the record. Only then does RePressed listen on the network (port 4748), it serves only the phone page, and control needs the secret in the QR code. It stops when the turntables close. The code is kept in `phone-code`, next to the albums, until *Disconnect phones* replaces it.
- **The Android app** (`android/`) shows that same phone page full screen. To find the computer again it asks addresses on its own network a random question at `/hello`, which only a computer that knows the code can answer, so the code itself is never sent around. `android/test.mjs` plays it on an emulator.
- On the phone, turn it sideways for both records with the mixer between them. **Lock** makes every touch start on the front of the chosen word.
- **Hooks** are 6-second cuts from any song, kept on the eight pads with the album. **Beat loop** repeats whole bars at the tempo found around the playhead (best with stems). **Feel** sets slide length and vinyl weight.
