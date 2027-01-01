<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/sawtlab-on-dark.svg">
    <img src="docs/brand/sawtlab-on-light.svg" alt="SawtLab" width="420">
  </picture>
</p>

A music studio for friends, in the browser. Record, tune, mix and master on a computer or a phone, and work on a song together. Free, without ads.

SawtLab is a changed version of **[OpenLabanda.Studio](https://github.com/jayp-st-author/OpenLabanda)**. The studio, its sound and the BandLab import are that project's work. If you want a studio for everybody, go there first.

## What SawtLab adds

- **Its own look:** a new studio layout, effect cards you can sort into a chain, and takes that fold out under a track
- **Correct Tune:** a tuning dial, with a highlight on the notes you sing
- **Delay test:** measures the delay of your microphone, so recordings sit on the beat
- **Accounts:** email and password, with a recovery code
- **Working together:** an owner and collaborators, an invite link for a project, and a link to listen to one revision
- **Small revisions:** a saved revision takes only the space of what changed
- **Voice training and mastering:** each on its own screen

Two people can't edit at the same moment yet. If both change a song, SawtLab keeps both versions.

## Run it

You need [Node.js](https://nodejs.org) 24.

```bash
npm ci
npm run dev
```

To try accounts and invitations on your own computer, build the website and start it. Accounts and online copies are gone when you stop it.

```bash
npm run site
npm run site:try
```

[SAWTLAB.md](SAWTLAB.md) explains how to put it online. Accounts need a secret invite code. Set it at your host and never write it in this repository.

## Tests

```bash
npm run check
npm test
```

## From the original project

The changelog, the roadmap, the contribution guide and most of `docs/` were written for OpenLabanda.Studio and may not match SawtLab. The `android`, `doorman` and `firebase` folders belong to its app and its online studio, which SawtLab doesn't use.

What is known about BandLab's project format builds on [Bandlab2FL](https://github.com/AquaDanCookie/Bandlab2FL) and [bandlab-mcp](https://github.com/BerkantACUN/bandlab-mcp), both under the MIT licence.

SawtLab has no connection to BandLab. BandLab is a trademark of its owner.

## Licence

[GNU AGPL, version 3 or later](LICENSE), like the original. If you change SawtLab and let others use it, give them the source code of your version too. Other people's work in the studio is listed in [public/licenses.txt](public/licenses.txt).
