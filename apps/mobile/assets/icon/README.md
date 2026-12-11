# App icon

`mark.svg` is the only source. Every Android and iOS icon file is generated from it by
`scripts/generate-app-icons.js`. Don't edit the PNGs or the adaptive-icon XML by hand.

The mark is a mint wallet (`darkColors.primary`, #00E599) with a card tucked in and a clasp, on the
dark background (`darkColors.background`, #090D16), the same colors as the dark splash. It's drawn
on Android's 108dp adaptive-icon canvas and stays inside the 66dp safe circle, so no launcher mask
(circle, squircle, rounded square) cuts it.

## Regenerate

```sh
brew install librsvg                       # once: provides rsvg-convert
yarn workspace @pocketly/mobile icons      # rewrites every file listed below
```

Running it again without changes leaves `git status` clean.

## What it writes

| Where | What |
| --- | --- |
| `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher{,_round}.xml` | Adaptive icon (API 26+): background color, foreground, monochrome |
| `android/app/src/main/res/values/ic_launcher_background.xml` | The background color, #090D16 |
| `android/app/src/{main,jsCore,kmpCore}/res/mipmap-*/ic_launcher_foreground.png` | Foreground layer, 108dp at every density |
| `android/app/src/main/res/mipmap-*/ic_launcher_monochrome.png` | Themed-icon layer (Android 13+), one for both flavors |
| `android/app/src/{main,jsCore,kmpCore}/res/mipmap-*/ic_launcher{,_round}.png` | Legacy square and round icons (API 24–25) |
| `ios/Pocketly/Images.xcassets/AppIcon.appiconset/` | One 1024 px universal icon without an alpha channel (Xcode derives the other sizes) |

## Flavors

jsCore and kmpCore install side by side ("Pocketly JS" and "Pocketly KMP"), so each one's card has its
own color: amber #F59E0B on jsCore, violet #A78BFA on kmpCore. `src/main` and iOS (which has no
flavors) use a white card, #F2F5F9. The themed (monochrome) icon is the same for both. To change a
color, edit `CARD` in the script and run it again.

`__tests__/NativeTheme.test.ts` checks that the background and the wallet still match the tokens.
