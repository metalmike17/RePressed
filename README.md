<p align="center"><img src="docs/banner.webp" alt="RePressed. Master the album. Swap the mic. Scratch the vocal." width="100%"></p>

<p align="center">
  <a href="https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-Setup.exe"><img src="https://img.shields.io/badge/Download_for_Windows-ff6a1f?style=for-the-badge" alt="Download for Windows" height="42"></a>
  &nbsp;
  <a href="#linux"><img src="https://img.shields.io/badge/Get_it_on_Linux-211e1b?style=for-the-badge" alt="Get it on Linux" height="42"></a>
  &nbsp;
  <a href="#android-the-scratch-app"><img src="https://img.shields.io/badge/Scratch_app_for_Android-211e1b?style=for-the-badge" alt="Scratch app for Android" height="42"></a>
</p>

**RePressed is a studio rack and a pair of turntables for the music you already have.** Drop in an album and it comes back mastered. Then pull the vocal out of the song, run it through a different microphone and preamp, add effects, and scratch it over the beat with your phone as the record.

Everything runs on your own computer. No account, no uploads, no subscription.

<p align="center"><img src="docs/scratching.webp" alt="A record being scratched on the RePressed turntables while the beat plays on the other deck" width="100%"></p>

## Change the microphone after the song is finished

Lift the vocal out of a finished song, then flip through microphones and preamps while it plays. Each one changes the tone and warmth of the voice and leaves the music alone.

<p align="center"><img src="docs/microphones.webp" alt="Flipping through microphones and preamps in the vocal booth" width="100%"></p>

| 10 microphones | What it does to the voice |
|---|---|
| Neumann U 47 | Full lows, forward mids, airy top |
| Telefunken ELA M 251 | Deep lows, detailed mids, silky top |
| Neumann U 67 | Smooth and musical |
| Neumann U 87 Ai | Even, with a little top lift |
| Sony C-800G | Ultra clear, bright and up front |
| AKG C414 XLII | Open, with a broad presence lift |
| Neumann TLM 103 | Clean, with an airy rise |
| Shure SM7B | Warm, smooth, soft top |
| Electro-Voice RE20 | Even lows and mids, never harsh |
| Manley Reference Gold | Transparent, sparkling top |

| 8 preamps | What it adds |
|---|---|
| Neve 1073 | Thick and warm with a soft sheen |
| API 512c | Punchy, forward mids |
| SSL 4000 | Clear, tight and detailed |
| Telefunken V76 | Rich, rounded, vintage |
| Universal Audio 610 | Warm, and gritty when pushed |
| Avalon VT-737sp | Polished, with smooth air |
| Manley Voxbox | Big, creamy and open |
| Grace m101 | Clean and uncoloured |

That makes 80 combinations. **Mic amount**, **Preamp drive** and **Vocal level** set how far each one goes.

<sub>These settings imitate the general character of each unit. They are not measured models. The names belong to their owners, who are not connected with RePressed.</sub>

## Then add the effects

De-esser, compressor, reverb, echo, a doubler for width and **Body** for thicker, heavier vocals. Start from one of seven sounds and turn the knobs from there: *Natural room, Radio ready, Vintage plate, Slapback, Big hall, Thick double* and *Dream echo*.

<p align="center"><img src="docs/effects.webp" alt="The vocal effects rack" width="100%"></p>

## Scratch it

Two decks, a scratch mixer and the lifted vocal on its own record.

- **Your phone is the vinyl.** Scan a code and slide your finger on the record. Hold the phone sideways for both decks and the mixer. Use any phone's browser, or the [Android app](#android-the-scratch-app).
- **Eight pads** for scratches, drums, hooks and cue points. Baby, chirp, flare, crab, transformer and more.
- **Echo, flanger, stutter and brake** on the paddles.
- **Beat loops** that follow the song's own tempo.
- **Record your moves**, layer more on top, and save the mix as FLAC.

<p align="center"><img src="docs/phone.webp" alt="Two records and a mixer on a phone held sideways" width="720"></p>

## Master the whole album

RePressed listens to every song, then sets EQ, compression, warmth, width and loudness so the album sounds like one record. Every knob is yours to change, and **Original** and **Mastered** play at equal loudness, so you can judge the sound and not the volume.

<p align="center"><img src="docs/mastering.webp" alt="The mastering rack with an album loaded" width="100%"></p>

- **Stem mixer:** separate faders, EQ and punch for vocals, drums, bass and everything else.
- **Clean up:** repairs clipping and removes vinyl crackle, tape hiss and mains hum.
- **Album splitter:** cuts one long file into songs.
- **Export:** 24-bit FLAC or WAV, 16-bit FLAC, or 320k MP3. Your original files are never changed.

<p align="center"><img src="docs/stems.webp" alt="The stem mixer" width="100%"></p>

## Get started

### Windows

1. [Download the installer](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-Setup.exe) and open it. It needs 64-bit Windows 10 or 11.
2. Windows may say it does not recognize the app, because RePressed has no paid signing certificate. Choose **More info**, then **Run anyway**.
3. Open RePressed from the desktop or the Start menu.

Prefer not to install? [Get the portable zip](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-Windows-portable.zip), unpack it and open `RePressed.bat`.

### Linux

Pick one. They are for 64-bit Intel and AMD computers, and bring everything they need.

| Download | How to open it |
|---|---|
| [**AppImage**](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-x86_64.AppImage), for any Linux | Allow it to run in its file properties, then double-click it |
| [**Flatpak**](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed.flatpak) | `flatpak install --user RePressed.flatpak` |
| [**.deb**](https://github.com/metalmike17/RePressed/releases/latest/download/repressed_amd64.deb), for Ubuntu, Debian and Mint | `sudo apt install ./repressed_amd64.deb` |
| [**Tarball**](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-Linux-x86_64.tar.xz) | Unpack it and run `./repressed` |

RePressed opens in Brave, Chrome, Chromium or Edge as its own window, or in your usual browser.

<details><summary>Run it from the source code</summary>

You need [Node.js](https://nodejs.org) 22 or newer, ffmpeg, and [uv](https://docs.astral.sh/uv/) for lifting vocals.

```sh
git clone https://github.com/metalmike17/RePressed.git
cd RePressed
./start.sh
```

</details>

### Android: the Scratch app

Scratch turns your phone into the record, full screen and always sideways. The sound comes from your computer, so you need RePressed 1.2 or newer running there, with the phone on the same Wi-Fi or connected by USB tethering.

1. On the phone, [download the app](https://github.com/metalmike17/RePressed/releases/latest/download/RePressed-Scratch.apk) and open it. Android asks you to allow installs from your browser, because the app is not in the Play Store. It needs Android 8 or newer.
2. On the computer, open the turntables and press **Use your phone**.
3. In the app, press **Scan the code**.

You scan once. After that the app finds your computer by itself whenever **Use your phone** is on. To unpair it, press **Disconnect phones**. The app only talks to your computer, and uses the camera only to scan the code.

### Turning on vocals and turntables

The microphones, effects, stem mixer and turntables need a one-time download. Open the **Vocal booth** tab and press **Set it up**. It takes about 2 GB, or around 6 GB with an NVIDIA graphics card, which makes lifting vocals much faster. Mastering works without it.

## Good to know

- Albums are saved automatically, and masters go to `Music/Mastered`.
- Use wired headphones or speakers for scratching. Bluetooth adds a delay.
- Please only use music you have the right to use.

Want to look inside? [How RePressed works](docs/how-it-works.md). Found a problem or have an idea? [Open an issue](https://github.com/metalmike17/RePressed/issues).

RePressed is free and open under the [MIT license](LICENSE).

<sub>Vocal separation by [Demucs](https://github.com/adefossez/demucs). Sound files handled by [FFmpeg](https://ffmpeg.org). The album in the pictures is a made-up demo.</sub>
