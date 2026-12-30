# Try the memory demo in Windows PowerShell

You'll need Git and Node.js 24.12 or newer with npm. Open PowerShell in a folder where you want to keep the checkout.

```powershell
git --version
node --version
npm.cmd --version
```

If Node reports a version below 24.12, update it before continuing. The demo runs from source with sample issues and a temporary local database. It needs no `npm install`, model, account or API key.

```powershell
git clone https://github.com/HatcherLabs/HatchAI.git
Set-Location HatchAI
npm.cmd run demo:memory
```

## What to look for

1. Under `First draft`, the reply to sample issue 42 starts with “Mulțumesc”. The demo remembered Romanian as the reply language.
2. Under `After restart and approval`, the demo has reopened the same database and approved a rule to ignore issue 42. Look for `"status": "ignored"` followed by `"status": "done"`. Issue 43 still gets a Romanian draft.
3. Under `After forgetting the language preference`, the next draft starts with “Thanks”.

The restart happens inside the demo. It removes its temporary database at the end, so you can run the command again from the same checkout.
