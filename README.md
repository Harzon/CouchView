# CouchView

**Turn your Windows PC into a TV.** A full-screen home for your apps and Steam games, made to be used from the sofa with a controller. Mouse and keyboard work too.

![CouchView home screen with apps](screenshots/apps.png)

## Your games, front and center

Installed Steam games get their own page with cover art. Press **LB** / **RB** to switch between Apps and Games.

![Games page](screenshots/games.png)

## A profile for everyone

Each person has their own apps, look, sound and controller settings.

![Who's watching screen](screenshots/profiles.png)

## Switch screen layouts

Arrange your monitors, choose resolution and refresh rate, and save the layout as a profile. Switch to it from CouchView or with a shortcut.

![Screen profile editor](screenshots/screens.png)

## Ready in a minute

A short first-time setup covers language, controller, screens, appearance, startup and browser.

![First-time setup](screenshots/setup.png)

## More features

- **In-game menu:** press the Xbox button to pause a game or app, then resume, go Home or exit
- **CouchBrowse:** install the [controller-friendly browser](https://github.com/Harzon/CouchBrowse) during setup
- **7 languages:** English, العربية, Español, Français, Deutsch, Türkçe and Русский
- **Light, dark or auto** appearance, with changing wallpapers
- **Sleep or shut down** your PC from Settings
- **Updates** from inside the app

## Controls

| Button | Action |
|---|---|
| A | Open |
| B | Back |
| X | Search |
| Menu | Settings |
| LB / RB | Apps / Games |
| Xbox | In-game menu |
| Xbox twice | Switch screen profile and open CouchView |

## Run from source

Needs Windows 10 or 11 and [Node.js](https://nodejs.org) 22.12 or newer.

```
npm install
npm start
```

## Build for Windows

```
npm run build
```

The app is written to `dist/CouchView-win32-x64`. Run `CouchView.exe` from there.

## Publish an update

1. Raise `version` in `package.json`.
2. Run `npm run build`.
3. Create a release tagged with the same version, such as `v1.0.1`.
4. Attach `dist/CouchView-win32-x64/resources/app.asar` to it.

Wallpapers are from [Unsplash](https://unsplash.com).
