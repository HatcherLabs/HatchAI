# Run the offline memory demo on Linux or macOS

Open Bash or zsh in the directory where you want to keep the checkout.
Check that Git, Node.js **24.12 or newer**, and npm are available:

```sh
git --version
node --version
npm --version
```

If Node is older than 24.12, update it before continuing. Cloning needs
network access. The demo itself runs offline using sample issues, with no
package installation, model, account or API key.

```sh
git clone https://github.com/HatcherLabs/HatchAI.git
cd HatchAI
npm run demo:memory
```

## Compare the replies

- **First draft** starts with “Could you”. The brief reply preference is active.
- **After restart and approval** shows issue 42 as `ignored` and issue 43 as
  `done`. The draft for 43 still starts with “Could you”, so the preference
  survived the restart.
- **After forgetting the style preference** shows a draft starting with
  “Thanks for flagging”. The request for details now follows that greeting.

The [demo](../examples/memory-demo.ts) creates `journal.sqlite` inside a new
`hatch-memory-demo-*` directory under your system's temporary directory.
To see which temporary directory Node uses, run:

```sh
node -p "require('node:os').tmpdir()"
```

The demo reopens the same database during the restart, then removes its
temporary directory when it finishes. Run `npm run demo:memory` again from
the same checkout to start fresh.
