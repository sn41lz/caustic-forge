# Contributing

There is nothing to install. You need Node 22 or newer.

```sh
node serve.mjs     # open http://localhost:8080
npm test           # a few seconds
npm run demo       # regenerate assets/caustic-demo.svg
```

## Ground rules

- No runtime or development dependencies, and no build step. What is in the repository is what the browser loads.
- Code in `src/` runs unchanged in the browser, a Web Worker and Node. Keep DOM access in `app.js` and file access in `cli.mjs`.
- A change to a forward model needs its adjoint updated and a finite-difference test.
- Physics claims in the UI or README need a test or a reference.
- If you change a solver, include `node cli.mjs --json` metrics from before and after in the pull request.

## Useful things to work on

- Photos of real prints, with the settings used. This is the biggest gap.
- Extended or diverging light sources in the forward model.
- A limit on minimum surface curvature radius for CNC tools.
